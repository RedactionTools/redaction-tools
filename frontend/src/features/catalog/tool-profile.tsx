'use client'

import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/markdown'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { analytics } from '@/lib/analytics'
import { useGetTool } from '@/lib/api/generated/catalog/catalog'
import type { PlanOut, ToolDetailOut } from '@/lib/api/generated/model'
import { basePrice, overagePrice, packPrices } from '@/lib/catalog/document-cost'
import { formatAmount, formatUnit, priceSentence } from '@/lib/catalog/format'

import { CommentSection } from '@/features/comments/comment-section'
import { ClaimListing } from './claim-listing'
import { DocumentCostCalculator } from './document-cost-calculator'
import { PriceProvenanceBadge } from './price-provenance-badge'
import { Editable } from './staff/editable'
import { FaqEditor } from './staff/faq-editor'
import { FacetEditor } from './staff/facet-editor'
import { LogoEditor, ScreenshotManager } from './staff/media-editors'
import { PlansEditor } from './staff/plans-editor'
import { StaffPanel } from './staff/staff-panel'
import { ToolFieldEditor } from './staff/tool-field-editor'
import { useIsStaff } from './staff/use-is-staff'
import { ToolLogo } from './tool-logo'
import { ToolScreenshots } from './tool-screenshots'
import { VendorMaintainedBadge } from './vendor-maintained-badge'

/** The plan's own published figure, shared with the cost calculator so the two
 *  tables can never quote the same plan differently. */
export function planPrice(plan: PlanOut): string {
  const price = basePrice(plan)
  if (price) return `${formatAmount(price.amount, price.currency)} ${formatUnit(price.unit)}`
  if (plan.is_trial && plan.trial_days) return `${plan.trial_days}-day trial`
  if (plan.is_enterprise_quote) return 'Contact sales'
  if (plan.is_free_tier) return 'Free'
  return 'Not published'
}

/**
 * What the plan charges past its allowance, when it meters.
 *
 * Shown wherever the plan's own price is: a metered plan is two published
 * figures, and quoting only the fee is how a comparison table understates it.
 */
export function planOverage(plan: PlanOut): string | null {
  const price = overagePrice(plan)
  if (!price) return null
  return `then ${formatAmount(price.amount, price.currency)} ${formatUnit(price.unit)}`
}

/**
 * The credit packs a plan sells past its allowance, smallest first.
 *
 * On the plan row for the same reason the overage is: the packs are how the
 * plan is paid for once its allowance runs out.
 */
export function planPacks(plan: PlanOut): string | null {
  const packs = packPrices(plan)
  if (!packs.length) return null
  const lines = packs.map(
    (pack) =>
      `${pack.pack_quantity!.toLocaleString('en-US')} ${pack.unit}s ${formatAmount(pack.amount, pack.currency)}`,
  )
  return `then credit packs: ${lines.join(' · ')}`
}

export function ToolProfile({ slug }: { slug: string }) {
  const { data: tool, isPending } = useGetTool(slug)

  if (isPending || !tool) {
    return <Skeleton className="h-96 w-full" data-testid="tool-profile-skeleton" />
  }

  return (
    <article className="space-y-10">
      <ToolHeader tool={tool} />
      <KeyFacts tool={tool} />
      <Capabilities tool={tool} />
      {/* Before the plan table: a buyer works out what the tool is before what
          it costs, and this is the only part of the page that shows them the
          thing rather than describing it. */}
      <Editable
        label="screenshots"
        empty={tool.screenshots.length === 0}
        editor={(done) => <ScreenshotManager slug={tool.slug} onDone={done} />}
      >
        <ToolScreenshots name={tool.name} screenshots={tool.screenshots} />
      </Editable>
      <PlanTable tool={tool} />
      <DocumentCostCalculator tool={tool} />
      <Editorial tool={tool} />
      <Faq tool={tool} />
      {/* Last, because the page is written for a buyer: the vendor who came to
          correct it will read to the end, and a buyer should not meet a vendor
          call to action before the assessment. */}
      <SubmitBenchmark tool={tool} />
      <ClaimListing tool={tool} />
      <CommentSection targetType="tool" slug={tool.slug} />
      {/* After everything a reader sees: staff edit the page itself through
          the icons on each block, and this holds only what the page never
          shows. */}
      <StaffPanel slug={tool.slug} />
    </article>
  )
}

function ToolHeader({ tool }: { tool: ToolDetailOut }) {
  return (
    <header className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Editable
          label="logo"
          placement="corner"
          editor={(done) => <LogoEditor slug={tool.slug} onDone={done} />}
        >
          <ToolLogo name={tool.name} logoUrl={tool.logo_url} size="lg" />
        </Editable>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted-foreground text-sm">{tool.vendor.name}</p>
            {tool.is_vendor_maintained ? <VendorMaintainedBadge vendor={tool.vendor.name} /> : null}
          </div>
          <Editable
            label="name"
            editor={(done) => (
              <ToolFieldEditor
                slug={tool.slug}
                kind="text"
                field="name"
                label="Name"
                onDone={done}
              />
            )}
          >
            <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
              {tool.name}: pricing, features and limits
            </h1>
          </Editable>
        </div>
        <HeaderLinks tool={tool} />
      </div>
      <Editable
        label="tagline"
        editor={(done) => (
          <ToolFieldEditor
            slug={tool.slug}
            kind="text"
            field="tagline"
            label="Tagline"
            onDone={done}
          />
        )}
      >
        <p className="text-lg text-pretty">{tool.tagline}</p>
      </Editable>

      {/* The GEO payload: the same facts the table holds, stated as a sentence,
          because models quote sentences rather than cells. */}
      <p className="font-medium">{priceSentence(tool.name, tool.price_summary)}</p>

      {tool.is_first_party ? (
        <p className="border-border text-muted-foreground border-l-2 pl-3 text-sm italic">
          This is our own product. It appears in this catalog on the same terms as every other
          entry, is never sorted to the top, and its pricing is recorded the same way.{' '}
          <Link href="/about#disclosure" className="underline underline-offset-4">
            Read the full disclosure
          </Link>
          .
        </p>
      ) : null}
    </header>
  )
}

/**
 * An invitation to measure the tool, with or without results so far: anyone with an
 * account may submit, and the form opens with this tool already chosen. Beside the
 * claim rather than in the header, because it asks the reader for work - the header
 * is where a buyer goes next.
 */
function SubmitBenchmark({ tool }: { tool: ToolDetailOut }) {
  const heading = `Benchmark ${tool.name}`
  return (
    <section aria-label={heading}>
      <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>{heading}</CardTitle>
          <CardDescription className="mt-1">
            Run our public test documents through {tool.name} and upload what it returns. We score
            every file, and an editor reviews the result before it is published, credited to you.
          </CardDescription>
        </div>
        <Button asChild variant="outline" className="shrink-0">
          <Link href={`/benchmarks/pdf/submit?tool=${encodeURIComponent(tool.slug)}`}>
            Submit results
          </Link>
        </Button>
      </Card>
    </section>
  )
}

/**
 * Where a reader goes next: our own measurement of the tool, then the tool.
 *
 * The benchmark links are internal and followed, one per suite the tool has
 * approved results in. The website link is `nofollow`: the catalog is a
 * reference, not a vote, and every listing gets the same link on the same
 * terms - ours included. It opens a new tab, because the comparison is what
 * they will come back to.
 */
function HeaderLinks({ tool }: { tool: ToolDetailOut }) {
  if (!tool.website_url && tool.benchmarks.length === 0) return null

  return (
    <div className="flex shrink-0 flex-wrap gap-2 sm:ml-auto">
      {tool.benchmarks.map((benchmark) => (
        <Button key={benchmark.suite} asChild>
          <Link href={`/benchmarks/${benchmark.suite}/tools/${tool.slug}`}>
            {benchmark.name} benchmark
          </Link>
        </Button>
      ))}
      {tool.website_url ? (
        <Button asChild variant="outline">
          <a
            href={tool.website_url}
            target="_blank"
            rel="nofollow noopener noreferrer"
            onClick={() => analytics.capture('tool_website_visited', { tool_slug: tool.slug })}
          >
            Visit {tool.name}
            <span aria-hidden="true">↗</span>
          </a>
        </Button>
      ) : null}
    </div>
  )
}

function KeyFacts({ tool }: { tool: ToolDetailOut }) {
  // From the API's facets rather than a slug list here, so a value staff add
  // in the admin shows up without a deploy.
  const facets = (dimension: string) =>
    tool.facets
      .filter((facet) => facet.dimension === dimension)
      .map((facet) => facet.label)
      .join(', ') || 'Not recorded'

  const summary = tool.price_summary
  const facts: [string, string][] = [
    ['Vendor', tool.vendor.name],
    ['Headquarters', tool.vendor.hq_country || 'Not recorded'],
    ['Media', facets('media')],
    ['Deployment', facets('deployment')],
    ['Method', facets('method')],
    ['Free tier', summary.has_free_tier ? 'Yes' : 'No'],
    ['Trial', summary.is_trial && summary.trial_days ? `${summary.trial_days}-day trial` : 'None'],
    [
      'Entry price',
      summary.from_amount && summary.currency && summary.unit
        ? `${formatAmount(summary.from_amount, summary.currency)} ${formatUnit(summary.unit)}`
        : 'Not published',
    ],
  ]

  return (
    <Editable label="facets" editor={(done) => <FacetEditor slug={tool.slug} onDone={done} />}>
      <KeyFactsCard facts={facts} />
    </Editable>
  )
}

function KeyFactsCard({ facts }: { facts: [string, string][] }) {
  return (
    <Card>
      <CardTitle>Key facts</CardTitle>
      <dl className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2" data-testid="key-facts">
        {facts.map(([term, value]) => (
          <div key={term} className="flex justify-between gap-4 text-sm">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

/**
 * What the tool can actually do.
 *
 * The capability facets are the part of a listing a buyer is shortlisting on -
 * whether it OCRs, whether it truly removes content rather than drawing over
 * it - and they are recorded per tool with an editor behind each one. Rendered
 * from the API's labels rather than a slug map here, so the taxonomy has one
 * home.
 */
function Capabilities({ tool }: { tool: ToolDetailOut }) {
  const capabilities = tool.facets.filter((facet) => facet.dimension === 'capability')

  return (
    <Editable
      label="capabilities"
      empty={capabilities.length === 0}
      editor={(done) => <FacetEditor slug={tool.slug} dimensions={['capability']} onDone={done} />}
    >
      {capabilities.length ? (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">What it does</h2>
          <ul className="flex flex-wrap gap-2" data-testid="capabilities">
            {capabilities.map((facet) => (
              <li key={facet.slug}>
                <Badge tone="neutral">{facet.label}</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Editable>
  )
}

function PlanTable({ tool }: { tool: ToolDetailOut }) {
  return (
    <Editable label="plans" editor={(done) => <PlansEditor slug={tool.slug} onDone={done} />}>
      <PlanSection tool={tool} />
    </Editable>
  )
}

function PlanSection({ tool }: { tool: ToolDetailOut }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Plans and pricing</h2>
      <div data-testid="plan-table">
        <Table>
          <TableCaption>{tool.name} plans. Every figure records where it came from.</TableCaption>
          <TableHead>
            <TableRow>
              <TableHeader>Plan</TableHeader>
              <TableHeader>Price</TableHeader>
              <TableHeader>Includes</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {tool.plans.map((plan) => (
              <TableRow key={plan.code} data-testid={`plan-row-${plan.code}`}>
                <TableCell className="font-medium">{plan.name}</TableCell>
                <TableCell label="Price">
                  <span className="flex flex-wrap items-center gap-2">
                    {planPrice(plan)}
                    {basePrice(plan) ? (
                      <PriceProvenanceBadge
                        summary={{ ...tool.price_summary, source: basePrice(plan)!.source }}
                        slug={`${tool.slug}-${plan.code}`}
                      />
                    ) : null}
                  </span>
                  {planOverage(plan) ? (
                    <span className="text-muted-foreground block text-xs">{planOverage(plan)}</span>
                  ) : null}
                  {planPacks(plan) ? (
                    <span className="text-muted-foreground block text-xs">{planPacks(plan)}</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-muted-foreground" label="Includes">
                  {plan.highlights.join(' · ') || '—'}
                  {plan.limits.length ? (
                    <ul className="mt-1 list-none space-y-0.5">
                      {plan.limits.map((limit) => (
                        <li key={`${limit.kind}-${limit.label}`}>
                          {limit.label}: {limit.display}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ProvenanceLegend tool={tool} />
    </section>
  )
}

function ProvenanceLegend({ tool }: { tool: ToolDetailOut }) {
  return (
    <p className="text-muted-foreground text-sm" data-testid="provenance-legend">
      <span aria-hidden="true">⟳</span> read automatically from the vendor ·{' '}
      <span aria-hidden="true">✎</span> entered by our editors · <span aria-hidden="true">🏷</span>{' '}
      supplied by the vendor and not independently verified.
      {tool.pricing_url ? (
        <>
          {' '}
          Check the{' '}
          <a className="underline" href={tool.pricing_url} rel="nofollow noreferrer">
            vendor&apos;s pricing page
          </a>
          .
        </>
      ) : null}
    </p>
  )
}

function Editorial({ tool }: { tool: ToolDetailOut }) {
  // Staff see the empty blocks too: an edit button is the only way to fill one.
  const isStaff = useIsStaff()

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <h2 className="text-xl font-semibold">Our assessment</h2>
        <Editable
          label="assessment"
          editor={(done) => (
            <ToolFieldEditor
              slug={tool.slug}
              kind="multiline"
              field="description_md"
              label="Assessment (Markdown)"
              onDone={done}
            />
          )}
        >
          <Markdown>{tool.description_md}</Markdown>
        </Editable>
      </div>

      {tool.pros.length || tool.cons.length || isStaff ? (
        <div className="grid gap-6 sm:grid-cols-2">
          <Editable
            label="strengths"
            placement="inside"
            empty={tool.pros.length === 0}
            editor={(done) => (
              <ToolFieldEditor
                slug={tool.slug}
                kind="lines"
                field="pros"
                label="Strengths, one per line"
                onDone={done}
              />
            )}
          >
            <PointList title="Strengths" points={tool.pros} tone="ok" />
          </Editable>
          <Editable
            label="limitations"
            placement="inside"
            empty={tool.cons.length === 0}
            editor={(done) => (
              <ToolFieldEditor
                slug={tool.slug}
                kind="lines"
                field="cons"
                label="Limitations, one per line"
                onDone={done}
              />
            )}
          >
            <PointList title="Limitations" points={tool.cons} tone="warn" />
          </Editable>
        </div>
      ) : null}

      {/* Vendor copy is fenced and labelled, so the page's primary content stays
          editorial rather than quietly becoming syndicated marketing. */}
      <Editable
        label="vendor copy"
        empty={!tool.vendor_copy_md}
        editor={(done) => (
          <ToolFieldEditor
            slug={tool.slug}
            kind="multiline"
            field="vendor_copy_md"
            label="From the vendor"
            onDone={done}
          />
        )}
      >
        {tool.vendor_copy_md ? (
          <Card data-testid="vendor-copy">
            <CardTitle>From the vendor</CardTitle>
            <Markdown className="text-muted-foreground mt-2 text-sm" linkRel="nofollow ugc">
              {tool.vendor_copy_md}
            </Markdown>
          </Card>
        ) : null}
      </Editable>
    </section>
  )
}

/**
 * The questions a listing answers, as a description list.
 *
 * A `<dl>` rather than a disclosure widget: a question whose answer is behind a
 * click is a question an extractor has to guess is there, and this block exists
 * to be read by machines as much as by buyers. Rendered only when there is
 * something to answer, which is also the gate on the FAQPage markup.
 */
function Faq({ tool }: { tool: ToolDetailOut }) {
  return (
    <Editable
      label="questions"
      empty={tool.faq.length === 0}
      editor={(done) => <FaqEditor slug={tool.slug} onDone={done} />}
    >
      {tool.faq.length ? (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Common questions</h2>
          <dl className="space-y-4">
            {tool.faq.map((entry) => (
              <div key={entry.question} className="space-y-1">
                <dt className="font-medium">{entry.question}</dt>
                <dd className="text-muted-foreground text-pretty">{entry.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </Editable>
  )
}

function PointList({
  title,
  points,
  tone,
}: {
  title: string
  points: string[]
  tone: 'ok' | 'warn'
}) {
  if (points.length === 0) return null
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">
        <Badge tone={tone}>{title}</Badge>
      </h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </div>
  )
}
