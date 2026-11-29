import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getGetMeQueryKey } from '@/lib/api/generated/auth/auth'
import {
  getGetToolQueryKey,
  getListFacetsQueryKey,
  getListMyListingsQueryKey,
} from '@/lib/api/generated/catalog/catalog'
import { getStaffGetToolQueryKey } from '@/lib/api/generated/catalog-staff/catalog-staff'
import type { FacetDimensionOut, StaffToolOut } from '@/lib/api/generated/model'
import { makeTestQueryClient, renderWithProviders } from '@/test/render'

import { makeStaffTool, makeToolDetail } from '../fixtures'
import { ToolProfile } from '../tool-profile'

const session = vi.hoisted(() => ({ current: null as unknown }))

vi.mock('next-auth/react', () => ({
  useSession: () =>
    session.current
      ? { data: session.current, status: 'authenticated' }
      : { data: null, status: 'unauthenticated' },
  signIn: vi.fn(),
}))

const TOOL = makeToolDetail()

const FACETS: FacetDimensionOut[] = [
  {
    code: 'media',
    label: 'Media',
    values: [{ code: 'pdf', slug: 'pdf', label: 'PDF', has_landing_page: false, tool_count: 7 }],
  },
  {
    code: 'capability',
    label: 'Capability',
    values: [
      { code: 'ocr', slug: 'ocr', label: 'OCR', has_landing_page: false, tool_count: 4 },
      {
        code: 'batch',
        slug: 'batch',
        label: 'Batch processing',
        has_landing_page: false,
        tool_count: 5,
      },
      {
        code: 'true-removal',
        slug: 'true-removal',
        label: 'True content removal',
        has_landing_page: false,
        tool_count: 5,
      },
    ],
  },
]

/**
 * The write answers with `body`; the re-reads every save triggers answer with
 * the page as it was, so the refetch does not blank the profile mid-test.
 * Only writes are recorded in `writes`.
 */
function stubFetch(status: number, body: unknown) {
  const json = (payload: unknown, code = 200) =>
    new Response(JSON.stringify(payload), {
      status: code,
      headers: { 'Content-Type': 'application/json' },
    })
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!init?.method || init.method === 'GET') {
      if (String(url).includes('/screenshots')) return json(SCREENSHOTS)
      if (String(url).includes('/staff/tools/')) return json(makeStaffTool())
      if (String(url).includes('/catalog/tools/')) return json(TOOL)
      return json([])
    }
    return json(body, status)
  })
  return {
    get mock() {
      return {
        calls: spy.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET'),
      }
    },
  }
}

const PENDING_SHOT = {
  id: 9,
  tool: 'adobe-acrobat',
  alt_text: 'The redaction panel',
  caption: '',
  status: 'pending',
  source: 'vendor',
  source_url: '',
  width: 1600,
  height: 900,
  rendition_widths: [640],
  url: '/media/shot.webp',
  captured_at: null,
  review_note: '',
}
let SCREENSHOTS: unknown[] = []

const UPDATED = { slug: TOOL.slug, changed: ['tagline'], listable: true, listability_reasons: [] }
const ME = { id: 'u1', email: 'ed@example.com', name: 'Ed', is_staff: true }

function render({ staff, record = makeStaffTool() }: { staff: boolean; record?: StaffToolOut }) {
  session.current = { accessToken: 'token' }
  const queryClient = makeTestQueryClient()
  queryClient.setQueryData(getGetToolQueryKey(TOOL.slug), TOOL)
  queryClient.setQueryData(getGetMeQueryKey(), { ...ME, is_staff: staff })
  queryClient.setQueryData(getListMyListingsQueryKey(), [])
  queryClient.setQueryData(getListFacetsQueryKey(), FACETS)
  queryClient.setQueryData(getStaffGetToolQueryKey(TOOL.slug), record)
  return renderWithProviders(<ToolProfile slug={TOOL.slug} />, { queryClient })
}

describe('ToolProfile for staff', () => {
  beforeEach(() => {
    session.current = null
    SCREENSHOTS = []
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('offers staff an edit button on the tagline', () => {
    render({ staff: true })

    expect(screen.getByRole('button', { name: 'Edit tagline' })).toBeInTheDocument()
  })

  it('offers staff a claim link for the owner', () => {
    render({ staff: true })

    expect(screen.getByRole('button', { name: /create claim link/i })).toBeInTheDocument()
  })

  it('offers a signed-in reader who is not staff nothing to edit', () => {
    render({ staff: false })

    expect(screen.queryByRole('button', { name: /^edit /i })).not.toBeInTheDocument()
  })

  // One block, one save, one field: every field named in a write is a line in
  // the revision trail, and an unchanged one would be noise there.
  it('saves the tagline alone, then closes the editor', async () => {
    const fetchSpy = stubFetch(200, UPDATED)
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit tagline' }))
    const input = screen.getByLabelText('Tagline')
    await user.clear(input)
    await user.type(input, 'Redact with care')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
    const [url, init] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain('/api/v1/catalog/staff/tools/adobe-acrobat')
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ changes: { tagline: 'Redact with care' } })
    await waitFor(() => expect(screen.queryByLabelText('Tagline')).not.toBeInTheDocument())
  })

  // Strengths and limitations are lists, and an editor thinks of them as lines.
  it('edits the strengths one per line and saves them as a list', async () => {
    const fetchSpy = stubFetch(200, { ...UPDATED, changed: ['pros'] })
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit strengths' }))
    const input = screen.getByLabelText('Strengths, one per line')
    await user.type(input, '{enter}Fast batch mode')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      changes: { pros: ['Removes underlying content and metadata properly', 'Fast batch mode'] },
    })
  })

  // The refusal is the service's own words - it names the field or the rule -
  // and an editor can only correct what they are told.
  it('shows the reason a save was refused', async () => {
    stubFetch(422, { detail: 'website_url: that address is not public.' })
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit tagline' }))
    await user.type(screen.getByLabelText('Tagline'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('that address is not public')
    expect(screen.getByLabelText('Tagline')).toBeInTheDocument()
  })

  // A listing with no questions yet is exactly the one staff need to start.
  it('lets staff add the first question and answer', async () => {
    const fetchSpy = stubFetch(200, { ...UPDATED, changed: ['faq'] })
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit questions' }))
    await user.click(screen.getByRole('button', { name: 'Add a question' }))
    await user.type(screen.getByLabelText('Question 1'), 'Is it free?')
    await user.type(screen.getByLabelText('Answer 1'), 'No, but there is a trial.')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      changes: { faq: [{ question: 'Is it free?', answer: 'No, but there is a trial.' }] },
    })
  })

  // An edit can take a live page off the catalog - a cleared required field, a
  // plan with no price - and the public read then 404s. Staff have to be told,
  // on the page they are looking at, and told why.
  it('tells staff when the listing is not listable, and why', () => {
    render({
      staff: true,
      record: makeStaffTool({ listable: false, listability_reasons: ['Needs a tagline.'] }),
    })

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(/not listed/i)
    expect(status).toHaveTextContent('Needs a tagline.')
  })

  // The editor's notes never reach the public page, so without the panel there
  // would be nowhere on it to edit them.
  it('reaches the fields the public page never shows', () => {
    render({ staff: true, record: makeStaffTool({ editor_notes: 'Recheck the trial.' }) })

    expect(screen.getByText('Recheck the trial.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit editor notes' })).toBeInTheDocument()
  })

  // The suggestion points at "your listings", which only a maintainer has.
  it('offers the badge email only for a listing someone maintains', () => {
    render({ staff: true })

    expect(screen.queryByRole('button', { name: /email badge suggestion/i })).toBeNull()
  })

  it('emails the maintainers the badges and says who it went to', async () => {
    const fetch = stubFetch(200, { tool: TOOL.slug, sent_to: ['ceo@adobe.com'] })
    const user = userEvent.setup()
    render({ staff: true, record: makeStaffTool({ maintainers: ['ceo@adobe.com'] }) })

    expect(screen.getByTestId('staff-panel')).toHaveTextContent('ceo@adobe.com')
    await user.click(screen.getByRole('button', { name: /email badge suggestion/i }))

    const [url] = fetch.mock.calls[0]
    expect(String(url)).toContain(`/catalog/staff/tools/${TOOL.slug}/badge-suggestion`)
    expect(await screen.findByText(/sent to ceo@adobe\.com/i)).toBeInTheDocument()
  })

  it('shows when the prices were last verified and marks them verified today', async () => {
    const fetch = stubFetch(200, { slug: TOOL.slug, last_verified_at: '2026-10-29T09:00:00Z' })
    const user = userEvent.setup()
    render({ staff: true, record: makeStaffTool({ last_verified_at: '2026-09-15T00:00:00Z' }) })

    expect(screen.getByTestId('staff-panel')).toHaveTextContent(/prices last verified.*2026/i)
    await user.click(screen.getByRole('button', { name: /mark prices verified today/i }))

    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain(`/catalog/staff/tools/${TOOL.slug}/prices-verified`)
    expect(init?.method).toBe('POST')
  })

  it('shows readers no staff panel', () => {
    render({ staff: false, record: makeStaffTool({ editor_notes: 'Recheck the trial.' }) })

    expect(screen.queryByText('Recheck the trial.')).not.toBeInTheDocument()
  })

  describe('plans', () => {
    async function openPlan(user: ReturnType<typeof userEvent.setup>, action: RegExp) {
      await user.click(screen.getByRole('button', { name: 'Edit plans' }))
      await user.click(screen.getByRole('button', { name: action }))
    }

    it('renames a plan without touching its price', async () => {
      const fetchSpy = stubFetch(200, { tool: TOOL.slug, code: 'pro', changed: ['name'] })
      const user = userEvent.setup()
      render({ staff: true })

      await openPlan(user, /details of acrobat pro/i)
      const name = screen.getByLabelText('Plan name')
      await user.clear(name)
      await user.type(name, 'Acrobat Pro DC')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(String(url)).toContain('/api/v1/catalog/staff/tools/adobe-acrobat/plans/pro')
      expect(JSON.parse(String(init?.body))).toEqual({ changes: { name: 'Acrobat Pro DC' } })
    })
    // A price is published, never edited: the form starts from today's figure
    // and saving opens a new current row in that slot, closing the old one.
    it('publishes a new price for a plan, starting from the current one', async () => {
      const fetchSpy = stubFetch(201, { changed: true, price: {}, previous: null })
      const user = userEvent.setup()
      render({ staff: true })

      await openPlan(user, /price of acrobat pro/i)
      const amount = screen.getByLabelText('Amount')
      expect(amount).toHaveValue('22.9900')
      await user.clear(amount)
      await user.type(amount, '24.99')
      await user.click(screen.getByRole('button', { name: 'Publish price' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(String(url)).toContain('/plans/pro/prices')
      expect(JSON.parse(String(init?.body))).toMatchObject({
        amount: '24.99',
        unit: 'month',
        billing_period: 'monthly',
        currency: 'USD',
        is_overage: false,
      })
    })
    it('sets a cap on a plan', async () => {
      const fetchSpy = stubFetch(200, {
        tool: TOOL.slug,
        code: 'pro',
        kind: 'pages_per_month',
        label: 'Pages per month',
        display: '500 pages',
        created: true,
      })
      const user = userEvent.setup()
      render({ staff: true })

      await openPlan(user, /cap on acrobat pro/i)
      await user.selectOptions(screen.getByLabelText('Kind'), 'pages_per_month')
      await user.type(screen.getByLabelText('Value'), '500')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(String(url)).toContain('/plans/pro/limits/pages_per_month')
      expect(init?.method).toBe('PUT')
      expect(JSON.parse(String(init?.body))).toEqual({ value: 500, is_unlimited: false, note: '' })
    })

    function withCap() {
      const record = makeStaffTool()
      return makeStaffTool({
        plans: record.plans.map((plan) =>
          plan.code === 'pro'
            ? {
                ...plan,
                limits: [
                  {
                    kind: 'documents_per_month',
                    label: 'Documents per month',
                    value: '10 documents',
                    number: 10,
                    is_unlimited: false,
                    note: 'Pooled',
                  },
                ],
              }
            : plan,
        ),
      })
    }

    it('edits an existing cap, starting from its figure', async () => {
      const fetchSpy = stubFetch(200, {
        tool: TOOL.slug,
        code: 'pro',
        kind: 'documents_per_month',
        label: 'Documents per month',
        display: '20 documents',
        created: false,
      })
      const user = userEvent.setup()
      render({ staff: true, record: withCap() })

      await openPlan(user, /edit the documents per month cap of acrobat pro/i)
      expect(screen.getByLabelText('Kind')).toHaveValue('documents_per_month')
      const value = screen.getByLabelText('Value')
      expect(value).toHaveValue(10)
      expect(screen.getByLabelText('Note')).toHaveValue('Pooled')
      await user.clear(value)
      await user.type(value, '20')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(String(url)).toContain('/plans/pro/limits/documents_per_month')
      expect(JSON.parse(String(init?.body))).toEqual({
        value: 20,
        is_unlimited: false,
        note: 'Pooled',
      })
    })

    it('removes a cap', async () => {
      const fetchSpy = stubFetch(200, {
        tool: TOOL.slug,
        code: 'pro',
        kind: 'documents_per_month',
        removed: true,
      })
      const user = userEvent.setup()
      render({ staff: true, record: withCap() })

      await openPlan(user, /remove the documents per month cap of acrobat pro/i)

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(String(url)).toContain('/plans/pro/limits/documents_per_month')
      expect(init?.method).toBe('DELETE')
    })

    it('publishes a credit pack as a one-time purchase of pages', async () => {
      const fetchSpy = stubFetch(201, { changed: true, price: {}, previous: null })
      const user = userEvent.setup()
      render({ staff: true })

      await openPlan(user, /price of acrobat pro/i)
      const amount = screen.getByLabelText('Amount')
      await user.clear(amount)
      await user.type(amount, '5')
      await user.type(screen.getByLabelText(/pack size/i), '100')
      await user.click(screen.getByRole('button', { name: 'Publish price' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [, init] = fetchSpy.mock.calls[0]
      expect(JSON.parse(String(init?.body))).toMatchObject({
        amount: '5',
        unit: 'page',
        billing_period: 'one_time',
        is_overage: false,
        pack_quantity: 100,
      })
    })

    it('retires a credit pack the vendor stopped selling', async () => {
      const record = makeStaffTool()
      const withPack = makeStaffTool({
        plans: record.plans.map((plan) =>
          plan.code === 'pro'
            ? {
                ...plan,
                prices: [
                  ...plan.prices,
                  {
                    amount: '5.0000',
                    currency: 'USD',
                    unit: 'page',
                    billing_period: 'one_time',
                    is_overage: false,
                    pack_quantity: 100,
                    source: 'manual',
                    source_note: '',
                  },
                ],
              }
            : plan,
        ),
      })
      const fetchSpy = stubFetch(200, { tool: TOOL.slug, code: 'pro', removed: {} })
      const user = userEvent.setup()
      render({ staff: true, record: withPack })

      await openPlan(user, /retire the 100-page pack of acrobat pro/i)

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      const [url, init] = fetchSpy.mock.calls[0]
      expect(init?.method).toBe('DELETE')
      expect(String(url)).toContain('/plans/pro/prices?')
      expect(String(url)).toContain('pack_quantity=100')
      expect(String(url)).toContain('billing_period=one_time')
    })

    it('adds a plan', async () => {
      const fetchSpy = stubFetch(201, {
        tool: TOOL.slug,
        code: 'team',
        name: 'Team',
        has_pricing_position: false,
      })
      const user = userEvent.setup()
      render({ staff: true })

      await user.click(screen.getByRole('button', { name: 'Edit plans' }))
      await user.click(screen.getByRole('button', { name: 'Add a plan' }))
      await user.type(screen.getByLabelText('Code'), 'team')
      await user.type(screen.getByLabelText('New plan name'), 'Team')
      await user.click(screen.getByRole('button', { name: 'Create plan' }))

      await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
      expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
        code: 'team',
        name: 'Team',
        changes: {},
      })
    })
  })

  // Adds go first: removing the last value of a required dimension is refused,
  // so swapping one for another has to pass through holding both.
  it('saves a changed capability as an add, then a removal', async () => {
    const fetchSpy = stubFetch(200, {})
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit capabilities' }))
    await user.click(screen.getByRole('checkbox', { name: 'Batch processing' }))
    await user.click(screen.getByRole('checkbox', { name: 'OCR' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fetchSpy.mock.calls).toHaveLength(2))
    const [[addUrl, add], [removeUrl, remove]] = fetchSpy.mock.calls
    expect(add?.method).toBe('POST')
    expect(String(addUrl)).toContain('/tools/adobe-acrobat/facets')
    expect(JSON.parse(String(add?.body))).toMatchObject({ dimension: 'capability', value: 'batch' })
    expect(remove?.method).toBe('DELETE')
    expect(String(removeUrl)).toContain('/tools/adobe-acrobat/facets/capability/ocr')
  })

  it('uploads a new logo as a file', async () => {
    const fetchSpy = stubFetch(200, { ...UPDATED, changed: ['logo_url'], logo_url: '/media/l.png' })
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit logo' }))
    await user.upload(
      screen.getByLabelText('Logo file'),
      new File(['x'], 'logo.png', { type: 'image/png' }),
    )
    await user.click(screen.getByRole('button', { name: 'Upload logo' }))

    await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
    const [url, init] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain('/tools/adobe-acrobat/logo')
    expect((init?.body as FormData).get('image')).toBeInstanceOf(File)
  })

  // What a vendor sends in is invisible on the public page until someone
  // publishes it, so the page is where staff should find it waiting.
  it('lists a pending screenshot and publishes it', async () => {
    SCREENSHOTS = [PENDING_SHOT]
    const fetchSpy = stubFetch(200, { ...PENDING_SHOT, status: 'published' })
    const user = userEvent.setup()
    render({ staff: true })

    await user.click(screen.getByRole('button', { name: 'Edit screenshots' }))
    await user.click(await screen.findByRole('button', { name: 'Publish The redaction panel' }))

    await waitFor(() => expect(fetchSpy.mock.calls).not.toHaveLength(0))
    const [url, init] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain('/staff/screenshots/9/review')
    expect(JSON.parse(String(init?.body))).toEqual({ status: 'published', note: '' })
  })
})
