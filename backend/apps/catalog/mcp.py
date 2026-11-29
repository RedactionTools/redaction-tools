"""The catalog's staff MCP tools.

Thin on purpose. Every tool is a typed signature over a function in
`apps.catalog.staff`, which holds the rules and knows nothing about MCP. What
lives here is the shape of the conversation: what the model may pass, what it
gets back, and how a refusal reaches it.

Tool names are prefixed `catalog_` because "tool" is already the protocol's
word - an MCP tool called `list_tools` reads to a model as "list the MCP tools".
"""

import contextlib
from typing import Annotated, Any

import msgspec
from django_mcpz.server import ToolError
from msgspec import UNSET, Meta, Struct, UnsetType

from apps.accounts.mcp_auth import is_staff
from apps.catalog import staff

SLUG = Annotated[str, Meta(description="The tool's catalog slug, e.g. 'pdf-redaction'.")]
PLAN_CODE = Annotated[str, Meta(description="The plan's stable code, e.g. 'pro'.")]


@contextlib.contextmanager
def _as_tool_error():
    """Turn a refusal into an in-band error the model can correct from.

    Anything else stays an exception, which django_mcpz logs and reports
    generically - the right treatment for a bug, which a model cannot fix by
    rephrasing.
    """
    try:
        yield
    except staff.StaffError as exc:
        raise ToolError(str(exc)) from exc


def _changes(params, *keys):
    """The fields the caller actually passed, minus the ones that address the row."""
    return {
        field: value
        for field, value in msgspec.structs.asdict(params).items()
        if value is not UNSET and field not in keys
    }


class ListToolsParams(Struct):
    status: Annotated[
        str | UnsetType, Meta(description="Filter by draft, published or archived.")
    ] = UNSET
    q: Annotated[str | UnsetType, Meta(description="Substring of the name, slug or vendor.")] = (
        UNSET
    )
    unlistable_only: Annotated[
        bool | UnsetType,
        Meta(description="Only tools that do not yet clear the publication bar."),
    ] = UNSET
    limit: Annotated[int, Meta(ge=1, le=100)] = 20
    offset: Annotated[int, Meta(ge=0)] = 0


class ToolRow(Struct):
    slug: str
    name: str
    vendor: str
    status: str
    plans: int
    price_from: str | None
    listable: bool


class ToolPage(Struct):
    count: Annotated[int, Meta(description="The whole filtered set, not this page.")]
    items: list[ToolRow]


class SlugParams(Struct):
    slug: SLUG


class PriceOut(Struct):
    amount: str
    currency: str
    unit: str
    billing_period: str
    is_overage: bool
    pack_quantity: int | None
    source: str
    source_note: str


class LimitOut(Struct):
    kind: str
    label: str
    value: str


class PlanOut(Struct):
    code: str
    name: str
    tier_order: int
    is_public: bool
    is_free_tier: bool
    is_trial: bool
    trial_days: int | None
    is_enterprise_quote: bool
    min_seats: int
    highlights: list[str]
    source_url: str
    prices: list[PriceOut]
    limits: list[LimitOut]


class FacetOut(Struct):
    dimension: str
    value: str
    slug: Annotated[str, Meta(description="The URL segment. Not what the facet tools take.")]
    evidence_url: str
    verified_at: str | None


class ToolDetail(Struct):
    slug: str
    name: str
    vendor: str
    status: str
    website_url: str
    pricing_url: str
    docs_url: str
    logo_url: str
    is_first_party: bool
    tagline: str
    summary: str
    description_md: str
    vendor_copy_md: str
    pros: list[Any]
    cons: list[Any]
    editor_verdict: str
    editor_notes: str
    sort_order: int
    last_verified_at: str | None
    prices_changed_at: str | None
    editorial_reviewed_at: Annotated[
        str | None,
        Meta(description="When an editor signed the listing off; earns the Reviewed badge."),
    ]
    facets: list[FacetOut]
    plans: list[PlanOut]
    open_revisions: int
    open_price_proposals: int
    listable: bool
    listability_reasons: list[str]


class PlanList(Struct):
    tool: str
    plans: list[PlanOut]


class _ListingFields(Struct, kw_only=True):
    """The optional listing fields, shared by creating a tool and editing one.

    `kw_only` so a subclass can put required fields beside these defaulted ones.
    """

    pricing_url: str | UnsetType = UNSET
    docs_url: str | UnsetType = UNSET
    logo_url: Annotated[
        str | UnsetType, Meta(description="Site-relative path (preferred) or absolute URL.")
    ] = UNSET
    is_first_party: Annotated[
        bool | UnsetType, Meta(description="Our own product - triggers the disclosure banner.")
    ] = UNSET
    tagline: str | UnsetType = UNSET
    summary: Annotated[
        str | UnsetType, Meta(description="40-60 words; the liftable paragraph.")
    ] = UNSET
    description_md: Annotated[
        str | UnsetType,
        Meta(
            description=(
                "Our own editorial, in Markdown. 400 characters or more, or the "
                "tool is not listable. Vendor copy does not count - put that in "
                "vendor_copy_md."
            )
        ),
    ] = UNSET
    vendor_copy_md: Annotated[
        str | UnsetType, Meta(description='Fenced "From the vendor" block.')
    ] = UNSET
    pros: list[str] | UnsetType = UNSET
    cons: list[str] | UnsetType = UNSET
    faq: Annotated[list[dict[str, str]] | UnsetType, Meta(description="[{question, answer}]")] = (
        UNSET
    )
    editor_verdict: str | UnsetType = UNSET
    editor_notes: str | UnsetType = UNSET
    sort_order: Annotated[int, Meta(ge=0)] | UnsetType = UNSET


class UpdateToolParams(_ListingFields, kw_only=True):
    """Only the fields you pass are written. Omit a field to leave it alone."""

    slug: SLUG
    name: str | UnsetType = UNSET
    website_url: str | UnsetType = UNSET


class CreateToolParams(_ListingFields, kw_only=True):
    """A new listing. Only the first four are required; the rest can follow later."""

    slug: Annotated[
        str,
        Meta(
            description=(
                "The public URL segment, e.g. 'ai-redact'. Lowercase words and "
                "hyphens. It cannot be changed afterwards, so choose it with care."
            )
        ),
    ]
    name: str
    vendor: Annotated[
        str,
        Meta(
            description=(
                "The company's name. An existing vendor of that name is reused; "
                "otherwise one is created."
            )
        ),
    ]
    website_url: str


class CreateToolResult(Struct):
    slug: str
    vendor: str
    listable: Annotated[bool, Meta(description="Always false for a new draft.")]
    listability_reasons: Annotated[
        list[str], Meta(description="What is still missing before it can be published.")
    ]


class UpdateToolResult(Struct):
    slug: str
    changed: Annotated[
        list[str], Meta(description="Fields that actually moved; empty if nothing did.")
    ]
    listable: bool
    listability_reasons: list[str]


class SetToolReviewParams(Struct):
    slug: SLUG
    reviewed: Annotated[
        bool, Meta(description="True to sign the listing off as reviewed, false to take it back.")
    ]


class MarkPricesVerifiedParams(Struct):
    slug: SLUG
    verified_on: Annotated[
        str | UnsetType,
        Meta(
            description="ISO date the prices were checked, e.g. '2026-09-01'. Omit for now. "
            "Never in the future."
        ),
    ] = UNSET


class MarkPricesVerifiedResult(Struct):
    slug: str
    last_verified_at: str


class SetToolReviewResult(Struct):
    slug: str
    editorial_reviewed_at: str | None
    listable: bool
    listability_reasons: list[str]


class CreatePlanParams(Struct):
    slug: SLUG
    code: Annotated[
        str,
        Meta(
            description=(
                "A new stable code, lowercase and hyphenated, e.g. 'pro-plus'. "
                "The price crawler matches on it and it cannot be changed later."
            )
        ),
    ]
    name: Annotated[str, Meta(description="What the vendor calls the tier, e.g. 'Pro Plus'.")]
    tier_order: Annotated[int, Meta(ge=0)] | UnsetType = UNSET
    is_public: bool | UnsetType = UNSET
    is_free_tier: bool | UnsetType = UNSET
    is_trial: Annotated[bool | UnsetType, Meta(description="A trial is not a free tier.")] = UNSET
    trial_days: Annotated[int, Meta(ge=0)] | UnsetType = UNSET
    is_enterprise_quote: bool | UnsetType = UNSET
    min_seats: Annotated[int, Meta(ge=1)] | UnsetType = UNSET
    highlights: list[str] | UnsetType = UNSET
    source_url: str | UnsetType = UNSET


class CreatePlanResult(Struct):
    tool: str
    code: str
    name: str
    has_pricing_position: Annotated[
        bool,
        Meta(
            description=(
                "False until the plan has a current price, a free-tier flag or "
                "the quote-only flag. While it is False the plan is invisible "
                "to the public catalog."
            )
        ),
    ]


class SetPlanLimitParams(Struct):
    slug: SLUG
    code: PLAN_CODE
    kind: Annotated[
        str,
        Meta(
            description=(
                "pages_per_document, pages_per_month, documents_per_month, "
                "minutes_per_month, file_size_mb, seats, retention_days, "
                "api_calls_per_month or other."
            )
        ),
    ]
    value: Annotated[int, Meta(ge=0)] | UnsetType = UNSET
    is_unlimited: bool = False
    note: Annotated[
        str,
        Meta(description="What the vendor publishes instead of a number. Never a guess."),
    ] = ""


class SetPlanLimitResult(Struct):
    tool: str
    code: str
    kind: str
    label: str
    display: str
    created: bool


class UpdatePlanParams(Struct):
    """Only the fields you pass are written. Omit a field to leave it alone."""

    slug: SLUG
    code: PLAN_CODE
    name: str | UnsetType = UNSET
    tier_order: Annotated[int, Meta(ge=0)] | UnsetType = UNSET
    is_public: bool | UnsetType = UNSET
    is_free_tier: bool | UnsetType = UNSET
    is_trial: Annotated[bool | UnsetType, Meta(description="A trial is not a free tier.")] = UNSET
    trial_days: Annotated[int, Meta(ge=0)] | UnsetType = UNSET
    is_enterprise_quote: bool | UnsetType = UNSET
    min_seats: Annotated[int, Meta(ge=1)] | UnsetType = UNSET
    highlights: list[str] | UnsetType = UNSET
    source_url: str | UnsetType = UNSET


class UpdatePlanResult(Struct):
    tool: str
    code: str
    changed: list[str]


class SetPlanPriceParams(Struct):
    slug: SLUG
    code: PLAN_CODE
    amount: Annotated[str, Meta(description="Decimal string, e.g. '19.00'.")]
    unit: Annotated[
        str,
        Meta(
            description=(
                "month, year, seat_month, seat_year, page, document, minute, credit or one_time."
            )
        ),
    ]
    billing_period: Annotated[str, Meta(description="monthly, annual, one_time, usage or none.")]
    source_note: Annotated[
        str, Meta(description="Where the figure came from. Shown as its provenance.")
    ]
    currency: Annotated[str, Meta(min_length=3, max_length=3)] = "USD"
    is_overage: Annotated[
        bool,
        Meta(
            description=(
                "True only for the rate charged beyond a plan's included "
                "allowance - never for the plan's own price."
            )
        ),
    ] = False
    pack_quantity: Annotated[
        Annotated[int, Meta(ge=1)] | UnsetType,
        Meta(
            description=(
                "For a credit pack only: how many units (`unit`, e.g. page) one "
                "purchase of `amount` buys. Requires billing_period=one_time and "
                "is_overage=false. Each pack size is its own slot, so publish one "
                "call per pack; a plan with packs is priced past its allowance "
                "with them instead of an overage rate."
            )
        ),
    ] = UNSET
    source_evidence_url: Annotated[
        str, Meta(description="The vendor page the figure was read from.")
    ] = ""


class RemovePlanPriceParams(Struct):
    slug: SLUG
    code: PLAN_CODE
    billing_period: Annotated[
        str, Meta(description="The slot's billing period; one_time for a pack.")
    ]
    currency: Annotated[str, Meta(min_length=3, max_length=3)] = "USD"
    is_overage: bool = False
    pack_quantity: Annotated[
        Annotated[int, Meta(ge=1)] | UnsetType,
        Meta(description="The pack size to retire. Leave unset for a rate."),
    ] = UNSET


class RemovePlanPriceResult(Struct):
    tool: str
    code: str
    removed: PriceOut


class SetPlanPriceResult(Struct):
    changed: Annotated[
        bool, Meta(description="False when the figure had not moved and nothing was written.")
    ]
    price: PriceOut
    previous: PriceOut | None


class AddScreenshotParams(Struct):
    slug: SLUG
    image_url: Annotated[
        str,
        Meta(
            description=(
                "A public http(s) URL of the picture. Fetched server-side, so it "
                "must resolve to a public address."
            )
        ),
    ]
    alt_text: Annotated[
        str,
        Meta(
            description=(
                "What the picture shows, for a reader who cannot see it. Required, "
                "and not a caption: describe the interface, not the point being made."
            )
        ),
    ]
    caption: Annotated[str, Meta(description="Shown under the figure. Optional.")] = ""
    captured_at: Annotated[
        str | UnsetType,
        Meta(description="ISO date the interface looked like this, e.g. '2026-09-01'."),
    ] = UNSET
    status: Annotated[
        str | UnsetType,
        Meta(description="published (the default) or pending, to leave it for review."),
    ] = UNSET


class ScreenshotOut(Struct):
    id: int
    tool: str
    alt_text: str
    caption: str
    status: str
    source: str
    source_url: str
    width: int
    height: int
    rendition_widths: Annotated[
        list[int], Meta(description="The widths written. Never wider than the source.")
    ]
    url: str
    captured_at: str | None
    review_note: str


class ScreenshotList(Struct):
    tool: str
    items: list[ScreenshotOut]


class ReviewScreenshotParams(Struct):
    screenshot_id: Annotated[int, Meta(description="From catalog_list_screenshots.")]
    status: Annotated[str, Meta(description="published or rejected.")]
    note: Annotated[
        str, Meta(description="Why. Shown to the vendor who uploaded it, so write it for them.")
    ] = ""


class NoParams(Struct):
    pass


class FacetValueOut(Struct):
    code: str
    slug: str
    label: str


class FacetDimensionOut(Struct):
    code: str
    label: str
    required: Annotated[
        bool, Meta(description="A tool needs at least one value here to be a public page.")
    ]
    values: list[FacetValueOut]


class FacetVocabulary(Struct):
    dimensions: list[FacetDimensionOut]


FACET_DIMENSION = Annotated[
    str, Meta(description="The dimension's code, e.g. 'media'. See catalog_list_facets.")
]
FACET_VALUE = Annotated[
    str,
    Meta(
        description=(
            "The value's code within that dimension, e.g. 'pdf' - the code, not "
            "the slug, which differs for some (code 'api', slug 'api-tools')."
        )
    ),
]
EVIDENCE_URL = Annotated[str, Meta(description="The vendor page that backs the claim.")]
VERIFIED_AT = Annotated[str, Meta(description="ISO date the claim was checked, e.g. '2026-09-01'.")]


class ToolFacetParams(Struct):
    slug: SLUG
    dimension: FACET_DIMENSION
    value: FACET_VALUE


class AddToolFacetParams(Struct):
    slug: SLUG
    dimension: FACET_DIMENSION
    value: FACET_VALUE
    evidence_url: EVIDENCE_URL = ""
    verified_at: VERIFIED_AT | UnsetType = UNSET


class UpdateToolFacetParams(Struct):
    """Only the fields you pass are written. Omit a field to leave it alone."""

    slug: SLUG
    dimension: FACET_DIMENSION
    value: FACET_VALUE
    evidence_url: EVIDENCE_URL | UnsetType = UNSET
    verified_at: VERIFIED_AT | UnsetType = UNSET


class AddToolFacetResult(Struct):
    tool: str
    facet: FacetOut
    listable: bool
    listability_reasons: list[str]


class UpdateToolFacetResult(Struct):
    tool: str
    facet: FacetOut
    changed: Annotated[
        list[str], Meta(description="Fields that actually moved; empty if nothing did.")
    ]


class RemoveToolFacetResult(Struct):
    tool: str
    removed: FacetOut
    listable: bool
    listability_reasons: list[str]


class CreateClaimInviteParams(Struct):
    slug: SLUG
    email: Annotated[str, Meta(description="The owner's address. The link is emailed there.")]


class ClaimInviteResult(Struct):
    id: int
    tool: str
    email: str
    url: Annotated[str, Meta(description="The only copy of the link: it is not stored.")]
    emailed: Annotated[
        bool, Meta(description="Whether we emailed it. If false, send the link yourself.")
    ]
    created_at: str


LOGO_IMAGE_URL = Annotated[
    str,
    Meta(
        description=(
            "A public http(s) URL of a PNG, JPEG or WebP logo - not SVG, which is "
            "refused. Fetched server-side, so it must resolve to a public address."
        )
    ),
]


class SetToolLogoParams(Struct):
    slug: SLUG
    image_url: LOGO_IMAGE_URL


class SetToolLogoResult(Struct):
    slug: str
    logo_url: Annotated[str, Meta(description="Where the site now serves the logo from.")]
    changed: Annotated[
        list[str], Meta(description="['logo_url'], or empty if it was already this picture.")
    ]
    listable: bool
    listability_reasons: list[str]


class SetVendorLogoParams(Struct):
    vendor: Annotated[str, Meta(description="The company's name, as catalog_get_tool reports it.")]
    image_url: LOGO_IMAGE_URL


class SetVendorLogoResult(Struct):
    vendor: str
    logo_url: Annotated[str, Meta(description="Where the site now serves the logo from.")]


def register(server):
    """Attach the staff catalog tools to `server`."""

    @server.tool(
        description=(
            "List catalog tools - the products in the directory, not MCP tools. "
            "Includes drafts and archived rows, which the public API hides. "
            "Returns compact rows; call catalog_get_tool for the full record."
        ),
        read_only=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_list_tools(request, params: ListToolsParams) -> ToolPage:
        with _as_tool_error():
            return msgspec.convert(staff.list_tools(**_changes(params)), ToolPage)

    @server.tool(
        description=(
            "Read one listing in full: every editable field, its facets, its "
            "plans with their current prices, and listability_reasons - what "
            "stands between it and being a public page."
        ),
        read_only=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_get_tool(request, params: SlugParams) -> ToolDetail:
        with _as_tool_error():
            return msgspec.convert(staff.tool_detail(params.slug), ToolDetail)

    @server.tool(
        description="List one tool's plans, with their current prices and limits.",
        read_only=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_list_plans(request, params: SlugParams) -> PlanList:
        with _as_tool_error():
            return msgspec.convert(staff.list_plans(slug=params.slug), PlanList)

    @server.tool(
        description=(
            "Edit a listing. Only the fields you pass are written; omit the "
            "rest. The edit is live and is recorded as an applied revision. "
            "Returns the fields that actually moved, and whether the tool now "
            "clears the publication bar."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_update_tool(request, params: UpdateToolParams) -> UpdateToolResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.update_tool(
                    user=request.user, slug=params.slug, changes=_changes(params, "slug")
                ),
                UpdateToolResult,
            )

    @server.tool(
        description=(
            "Mark a listing as editorially reviewed, or take the review back. "
            "Only do this once an editor has actually read the listing through: "
            "it is what the owner's Reviewed badge claims, on their own site. "
            "The badge also needs the tool to be listable."
        ),
        read_only=False,
        destructive=False,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_set_tool_review(request, params: SetToolReviewParams) -> SetToolReviewResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.set_editorial_review(
                    user=request.user, slug=params.slug, reviewed=params.reviewed
                ),
                SetToolReviewResult,
            )

    @server.tool(
        description=(
            "Record that every price on a listing was checked against the vendor's "
            "page and still matches. This is the date the site shows as 'prices "
            "verified'. Call it only after you have actually compared each figure; "
            "for a figure that moved, catalog_set_plan_price stamps the check itself."
        ),
        read_only=False,
        destructive=False,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_mark_prices_verified(
        request, params: MarkPricesVerifiedParams
    ) -> MarkPricesVerifiedResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.mark_prices_verified(
                    user=request.user,
                    slug=params.slug,
                    verified_on=None if params.verified_on is UNSET else params.verified_on,
                ),
                MarkPricesVerifiedResult,
            )

    @server.tool(
        description=(
            "Add a new tool to the catalog as a draft. Call catalog_list_tools "
            "first so you do not create a duplicate. Only slug, name, vendor and "
            "website_url are required. Then add plans with catalog_create_plan. "
            "The result's listability_reasons shows what is still missing. "
            "Publishing is done in the admin, not here."
        ),
        read_only=False,
        destructive=False,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_create_tool(request, params: CreateToolParams) -> CreateToolResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.create_tool(
                    user=request.user,
                    slug=params.slug,
                    name=params.name,
                    vendor=params.vendor,
                    website_url=params.website_url,
                    changes=_changes(params, "slug", "name", "vendor", "website_url"),
                ),
                CreateToolResult,
            )

    @server.tool(
        description=(
            "Add a plan to a tool. The price is a separate call - "
            "catalog_set_plan_price - so a figure keeps its own provenance, and "
            "a published cap is catalog_set_plan_limit. A plan with no price, "
            "free-tier flag or quote-only flag holds no pricing position and "
            "stays invisible to the public catalog, so do not stop here."
        ),
        read_only=False,
        destructive=False,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_create_plan(request, params: CreatePlanParams) -> CreatePlanResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.create_plan(
                    user=request.user,
                    slug=params.slug,
                    code=params.code,
                    name=params.name,
                    changes=_changes(params, "slug", "code", "name"),
                ),
                CreatePlanResult,
            )

    @server.tool(
        description=(
            "Record a plan's published cap - a page allowance, a seat count, a "
            "file-size limit. Replaces the cap of that kind rather than adding "
            "a second. A cap with no number needs is_unlimited or a note: the "
            "catalog records what the vendor published, never a guess. "
            "pages_per_month is what makes an overage rate apply."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_set_plan_limit(request, params: SetPlanLimitParams) -> SetPlanLimitResult:
        with _as_tool_error():
            fields = _changes(params, "slug", "code")
            return msgspec.convert(
                staff.set_plan_limit(
                    user=request.user, slug=params.slug, code=params.code, **fields
                ),
                SetPlanLimitResult,
            )

    @server.tool(
        description=(
            "Edit one plan of one tool. Only the fields you pass are written. "
            "The plan's code cannot be changed - the price crawler matches on it."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_update_plan(request, params: UpdatePlanParams) -> UpdatePlanResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.update_plan(
                    user=request.user,
                    slug=params.slug,
                    code=params.code,
                    changes=_changes(params, "slug", "code"),
                ),
                UpdatePlanResult,
            )

    @server.tool(
        description=(
            "Publish a plan's price. The figure it supersedes is closed rather "
            "than edited, so the published history survives. Exactly one "
            "current figure per plan, currency, billing period and overage "
            "flag - or, for a credit pack, per plan, currency and "
            "pack_quantity. Calling this with a figure that has not moved "
            "writes nothing."
        ),
        read_only=False,
        # Appends to a history and closes a row; it deletes nothing.
        destructive=False,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_set_plan_price(request, params: SetPlanPriceParams) -> SetPlanPriceResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.set_plan_price(user=request.user, **_changes(params)),
                SetPlanPriceResult,
            )

    @server.tool(
        description=(
            "Retire one of a plan's current figures without replacing it: a credit "
            "pack the vendor stopped selling, or a rate recorded by mistake. The "
            "row is closed, not deleted, so the price history keeps it. A figure "
            "that merely moved is corrected with catalog_set_plan_price instead."
        ),
        read_only=False,
        destructive=False,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_remove_plan_price(request, params: RemovePlanPriceParams) -> RemovePlanPriceResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.remove_plan_price(user=request.user, **_changes(params)),
                RemovePlanPriceResult,
            )

    @server.tool(
        description=(
            "Add a screenshot to a listing from a public image URL. The server "
            "fetches it, strips its metadata and renders it at every width the "
            "site serves, so pass the largest capture available rather than a "
            "pre-scaled one. alt_text is required. Published immediately unless "
            "you pass status=pending."
        ),
        read_only=False,
        destructive=False,
        idempotent=True,
        open_world=True,
        permission=is_staff,
    )
    def catalog_add_screenshot(request, params: AddScreenshotParams) -> ScreenshotOut:
        with _as_tool_error():
            return msgspec.convert(
                staff.add_screenshot(
                    user=request.user,
                    slug=params.slug,
                    image_url=params.image_url,
                    alt_text=params.alt_text,
                    caption=params.caption,
                    **_changes(params, "slug", "image_url", "alt_text", "caption"),
                ),
                ScreenshotOut,
            )

    @server.tool(
        description=(
            "List a listing's screenshots at every status. Pending rows are the "
            "ones the vendor sent in and nobody has looked at."
        ),
        read_only=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_list_screenshots(request, params: SlugParams) -> ScreenshotList:
        with _as_tool_error():
            return msgspec.convert(staff.list_screenshots(slug=params.slug), ScreenshotList)

    @server.tool(
        description=(
            "Publish or reject one screenshot. Rejecting keeps the row and the "
            "note, which is what the uploader is shown - so a rejection reads as "
            "a decision rather than as an upload that vanished."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_review_screenshot(request, params: ReviewScreenshotParams) -> ScreenshotOut:
        with _as_tool_error():
            return msgspec.convert(
                staff.review_screenshot(
                    user=request.user,
                    screenshot_id=params.screenshot_id,
                    status=params.status,
                    note=params.note,
                ),
                ScreenshotOut,
            )

    @server.tool(
        description=(
            "Set a listing's logo from a public image URL. The server fetches it, "
            "strips its metadata and re-hosts it, so the listing never hotlinks "
            "the vendor. Use this rather than writing logo_url with "
            "catalog_update_tool."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=True,
        permission=is_staff,
    )
    def catalog_set_tool_logo(request, params: SetToolLogoParams) -> SetToolLogoResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.set_tool_logo(
                    user=request.user, slug=params.slug, image_url=params.image_url
                ),
                SetToolLogoResult,
            )

    @server.tool(
        description=(
            "Set a vendor's logo from a public image URL, re-hosted the same way "
            "as catalog_set_tool_logo. The vendor is named, not slugged."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=True,
        permission=is_staff,
    )
    def catalog_set_vendor_logo(request, params: SetVendorLogoParams) -> SetVendorLogoResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.set_vendor_logo(
                    user=request.user, vendor=params.vendor, image_url=params.image_url
                ),
                SetVendorLogoResult,
            )

    @server.tool(
        description=(
            "List every facet dimension and its values - the vocabulary the "
            "facet tools take. Dimensions marked required need at least one "
            "value on a tool before it can be a public page."
        ),
        read_only=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_list_facets(request, params: NoParams) -> FacetVocabulary:
        with _as_tool_error():
            return msgspec.convert(staff.list_facets(), FacetVocabulary)

    @server.tool(
        description=(
            "Put one facet value on a tool, e.g. dimension 'compliance', value "
            "'hipaa'. Pass evidence_url for a claim a buyer would rely on. "
            "Refused if the tool already has it; edit that with "
            "catalog_update_tool_facet."
        ),
        read_only=False,
        destructive=False,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_add_tool_facet(request, params: AddToolFacetParams) -> AddToolFacetResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.add_tool_facet(
                    user=request.user,
                    slug=params.slug,
                    dimension=params.dimension,
                    value=params.value,
                    evidence_url=params.evidence_url,
                    **_changes(params, "slug", "dimension", "value", "evidence_url"),
                ),
                AddToolFacetResult,
            )

    @server.tool(
        description=(
            "Edit the evidence behind one of a tool's facets: evidence_url and "
            "verified_at. Only the fields you pass are written. To change the "
            "value itself, add the new one and remove the old."
        ),
        read_only=False,
        destructive=True,
        idempotent=True,
        open_world=False,
        permission=is_staff,
    )
    def catalog_update_tool_facet(request, params: UpdateToolFacetParams) -> UpdateToolFacetResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.update_tool_facet(
                    user=request.user,
                    slug=params.slug,
                    dimension=params.dimension,
                    value=params.value,
                    changes=_changes(params, "slug", "dimension", "value"),
                ),
                UpdateToolFacetResult,
            )

    @server.tool(
        description=(
            "Take one facet value off a tool. Refused when it is the last value "
            "on a required dimension of a published tool, since that would take "
            "the page down: add the replacement first."
        ),
        read_only=False,
        destructive=True,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_remove_tool_facet(request, params: ToolFacetParams) -> RemoveToolFacetResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.remove_tool_facet(
                    user=request.user,
                    slug=params.slug,
                    dimension=params.dimension,
                    value=params.value,
                ),
                RemoveToolFacetResult,
            )

    @server.tool(
        description=(
            "Mint a one-time claim link for a listing's owner. Whoever opens it "
            "while signed in becomes an approved maintainer with no further "
            "review, so send it only to someone you have verified. It never "
            "expires. It is emailed to the address; if `emailed` is false, "
            "pass the url on yourself. "
            "A link sent to the wrong person is revoked in the admin."
        ),
        read_only=False,
        destructive=False,
        idempotent=False,
        open_world=False,
        permission=is_staff,
    )
    def catalog_create_claim_invite(request, params: CreateClaimInviteParams) -> ClaimInviteResult:
        with _as_tool_error():
            return msgspec.convert(
                staff.create_claim_invite(user=request.user, slug=params.slug, email=params.email),
                ClaimInviteResult,
            )
