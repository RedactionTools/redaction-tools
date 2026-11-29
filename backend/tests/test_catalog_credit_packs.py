"""Credit packs: a plan whose pages past the allowance are bought up front.

A pack is a published price like any other - an amount for a quantity of
units - so it is a `PlanPrice` row with `pack_quantity` set, and inherits the
source, pinning and history every price has. A plan sells several at once, so
each pack size is its own slot.
"""

import json

import pytest

from apps.catalog.models import BillingPeriod, PlanPrice, PriceUnit, Tool
from apps.catalog.pricing import entry_price
from apps.catalog.staff import StaffError, remove_plan_price, set_plan_price

pytestmark = pytest.mark.django_db

SEEDED = "pdf-redaction"


@pytest.fixture
def staff_bearer(staff_user):
    from apps.accounts import jwt

    return {"headers": {"Authorization": f"Bearer {jwt.encode_access_token(staff_user)}"}}


def _pack(staff_user, quantity, amount, code="pro", **kwargs):
    return set_plan_price(
        user=staff_user,
        slug=SEEDED,
        code=code,
        amount=amount,
        unit=PriceUnit.PAGE,
        billing_period=BillingPeriod.ONE_TIME,
        pack_quantity=quantity,
        source_note="Vendor pricing page.",
        **kwargs,
    )


def _packs(code="pro"):
    return PlanPrice.objects.filter(
        plan__tool__slug=SEEDED, plan__code=code, is_current=True, pack_quantity__isnull=False
    )


def test_a_plan_can_sell_several_packs_at_once(staff_user):
    _pack(staff_user, 100, "5.00")
    _pack(staff_user, 500, "15.00")

    assert sorted(_packs().values_list("pack_quantity", flat=True)) == [100, 500]


def test_repricing_a_pack_closes_only_that_pack(staff_user):
    _pack(staff_user, 100, "5.00")
    _pack(staff_user, 500, "15.00")

    result = _pack(staff_user, 500, "12.00")

    assert result["changed"] is True
    assert result["previous"]["amount"] == "15.0000"
    current = {p.pack_quantity: str(p.amount) for p in _packs()}
    assert current == {100: "5.0000", 500: "12.0000"}


def test_a_pack_leaves_the_fee_and_the_overage_rate_alone(staff_user):
    before = set(
        PlanPrice.objects.filter(
            plan__tool__slug=SEEDED, plan__code="pro", is_current=True
        ).values_list("pk", flat=True)
    )

    _pack(staff_user, 100, "5.00")

    still = PlanPrice.objects.filter(pk__in=before, is_current=True).count()
    assert still == len(before)


def test_an_unchanged_pack_writes_nothing(staff_user):
    _pack(staff_user, 100, "5.00")

    assert _pack(staff_user, 100, "5.00")["changed"] is False
    assert PlanPrice.objects.filter(plan__code="pro", pack_quantity=100).count() == 1


def test_the_result_says_how_many_units_the_pack_buys(staff_user):
    assert _pack(staff_user, 100, "5.00")["price"]["pack_quantity"] == 100


@pytest.mark.parametrize(
    "overrides",
    [
        {"billing_period": BillingPeriod.MONTHLY},
        {"is_overage": True},
        {"unit": PriceUnit.MONTH},
        {"pack_quantity": 0},
    ],
)
def test_a_pack_must_be_a_one_time_purchase_of_units(staff_user, overrides):
    kwargs = {
        "user": staff_user,
        "slug": SEEDED,
        "code": "pro",
        "amount": "5.00",
        "unit": PriceUnit.PAGE,
        "billing_period": BillingPeriod.ONE_TIME,
        "pack_quantity": 100,
        "source_note": "Vendor pricing page.",
        **overrides,
    }
    with pytest.raises(StaffError):
        set_plan_price(**kwargs)


def test_removing_a_pack_closes_it_and_keeps_its_history(staff_user):
    _pack(staff_user, 100, "5.00")
    _pack(staff_user, 500, "15.00")

    result = remove_plan_price(
        user=staff_user,
        slug=SEEDED,
        code="pro",
        currency="USD",
        billing_period=BillingPeriod.ONE_TIME,
        pack_quantity=500,
    )

    assert result["removed"]["pack_quantity"] == 500
    assert list(_packs().values_list("pack_quantity", flat=True)) == [100]
    closed = PlanPrice.objects.get(plan__code="pro", pack_quantity=500)
    assert closed.is_current is False
    assert closed.effective_to is not None


def test_removing_a_price_that_is_not_there_is_refused(staff_user):
    with pytest.raises(StaffError):
        remove_plan_price(
            user=staff_user,
            slug=SEEDED,
            code="pro",
            currency="USD",
            billing_period=BillingPeriod.ONE_TIME,
            pack_quantity=500,
        )


def test_remove_plan_price_also_retires_a_plain_rate(staff_user):
    """The same call retires a stray rate, which has no other way out."""
    remove_plan_price(
        user=staff_user,
        slug=SEEDED,
        code="pro",
        currency="USD",
        billing_period=BillingPeriod.USAGE,
        is_overage=True,
    )

    assert not PlanPrice.objects.filter(
        plan__tool__slug=SEEDED, plan__code="pro", is_current=True, is_overage=True
    ).exists()


def test_a_pack_is_never_the_from_price(staff_user):
    """A $5 pack is not $5 a month, nor $0.21 a month over two years."""
    _pack(staff_user, 100, "0.50")

    tool = Tool.objects.get(slug=SEEDED)
    best = entry_price(tool.plans.all())

    assert best is None or best[2].pack_quantity is None


def test_the_public_profile_lists_the_packs(client, staff_user):
    _pack(staff_user, 100, "5.00")

    body = client.get(f"/api/v1/catalog/tools/{SEEDED}").json()

    plan = next(p for p in body["plans"] if p["code"] == "pro")
    packs = [p for p in plan["prices"] if p["pack_quantity"] is not None]
    assert [(p["pack_quantity"], p["amount"]) for p in packs] == [(100, "5.0000")]


def test_staff_can_publish_and_remove_a_pack_over_the_api(client, staff_bearer):
    url = f"/api/v1/catalog/staff/tools/{SEEDED}/plans/pro/prices"
    created = client.post(
        url,
        data=json.dumps(
            {
                "amount": "5.00",
                "unit": "page",
                "billing_period": "one_time",
                "pack_quantity": 100,
            }
        ),
        content_type="application/json",
        **staff_bearer,
    )
    assert created.status_code == 201, created.content
    assert created.json()["price"]["pack_quantity"] == 100

    removed = client.delete(
        f"{url}?currency=USD&billing_period=one_time&pack_quantity=100", **staff_bearer
    )
    assert removed.status_code == 200, removed.content
    assert not _packs().exists()
