# Admin UI direction

Binding for every change under `src/app/(admin)/**` and `src/components/admin/**`.
Building blocks live in `src/components/admin/ui` (import from `@/components/admin/ui`).
Reference screen: the package **Settings** tab (`cruise-package/PackageSettingsForm.tsx`).

## 1. Who and what

Reading: **operations tool for the Minar crew** (desk and phone at the jetty) who manage
packages, daily sailings, bookings, payment links and site settings. Mode: *Operate*.
Success = the task is done correctly on the first try.

- **Fast**: one screen per task, primary action top-right, save always reachable.
- **Dense**: 40px table rows, 14px body, no decorative whitespace, no hero headers.
- **Error-proof**: every irreversible action names its object and consequence and asks
  first; status is always spelled out, never colour alone.
- **Tone**: plain, specific, calm. Say what happens ("Its page returns 404"), not how
  the system feels. No "!!!", no "Are you sure?", no em dashes in UI copy.
- The tool should disappear into the task. Brand lives in the details (red focus
  ring, red selection), not in decoration. No gradients, glass, glow, glare cards.

## 2. Colour tokens

Defined in `src/app/(admin)/globals.css` (light `:root`, dark `.dark`). That file is
imported only by the `(admin)` root layout, which owns its own `<html>`; nothing leaks
to the public site. Always use the Tailwind names; never hard-code `red-500`,
`green-600`, `slate-900` etc. in admin code.

| Tailwind class | Token | Light | Dark | Use for |
|---|---|---|---|---|
| `bg-primary` / `text-primary-foreground` | `--primary` | `350 78% 42%` #BF1833 | `350 72% 50%` #DB2442 | Primary button, checked checkbox/radio, active nav, focus ring (`ring`) |
| `text-brand` | `--brand-text` | `350 78% 40%` | `350 90% 74%` | Red **text/icons** on page or card: links, selected label. Never use `text-primary` for text (3.9:1 in dark) |
| `bg-brand-subtle` / `text-brand-subtle-foreground` | `--brand-subtle(-foreground)` | `350 80% 97%` / `350 70% 32%` | `350 45% 14%` / `350 90% 82%` | Selected row / choice, active nav row |
| `bg-destructive` | `--destructive` | `12 80% 40%` #B83514 | `12 75% 45%` #C93F1D | ONLY the confirm button inside `ConfirmDialog` |
| `text-danger` / `bg-danger-subtle` | `--danger-text` / `--danger-subtle` | `12 80% 38%` / `12 90% 96%` | `12 90% 70%` / `12 45% 13%` | Field errors, `DangerButton`, error states |
| `text-success-text` / `bg-success-subtle` | `--success-*` | `152 62% 26%` / `145 55% 94%` | `150 55% 66%` / `152 40% 12%` | Confirmed, paid, available |
| `text-warning-text` / `bg-warning-subtle` | `--warning-*` | `28 85% 31%` / `40 95% 93%` | `38 90% 66%` / `36 50% 12%` | Reserved (unpaid hold), maintenance |
| `text-info-text` / `bg-info-subtle` | `--info-*` | `212 75% 36%` / `212 90% 96%` | `212 90% 74%` / `212 45% 14%` | Admin hold, active link |
| `bg-background` | | `240 5% 97.5%` | `240 6% 7%` | Page (grey) |
| `bg-card` | | white | `240 5% 9.5%` | `AdminSection`, tables, dialogs |
| `bg-muted` / `text-muted-foreground` | | `240 5% 94%` / `240 4% 40%` | `240 4% 14%` / `240 5% 66%` | Table header, secondary text (5.3:1+) |
| `bg-accent` | | `240 5% 93%` | `240 4% 16%` | Neutral **hover** (shadcn ghost/menu). It is not the brand |

Measured contrast (WCAG): white on primary 6.2 (light) / 4.8 (dark); brand text 6.3 / 7.7;
white on destructive 5.9 / 5.0; every status text on its subtle surface at least 5.7.

**Brand red vs destructive.** They are different hues (crimson 350 vs vermilion 12),
but hue alone is not enough, so treatment carries the difference:
1. At rest a destructive trigger is **never filled**: it is `DangerButton` (outline, danger
   text) with a verb label and usually `Trash2`/`Ban` icon. Solid red at rest always means
   "primary, safe".
2. The **solid danger fill appears only inside `ConfirmDialog`**, after the operator has
   read what will happen. Cancel has initial focus.
3. Brand red never carries a destructive icon.

Unticked checkboxes use a neutral border (overridden in the admin stylesheet); only a
checked control turns red.

## 3. Type

Inter (already loaded as `--font-sans`), one family. Fixed rem scale, ratio about 1.15.
Numbers in tables and number inputs are tabular (global rule).

| Role | Classes |
|---|---|
| Page title (`AdminPage`) | `text-xl` on phones, `text-2xl` from `sm`, `font-semibold tracking-tight` |
| Section title (`AdminSection`) | `text-base font-semibold` |
| Body, inputs, table cells | `text-sm` |
| Label | `text-sm font-medium` |
| Help text | `text-[0.8125rem] leading-5 text-muted-foreground` (13px) |
| Table header, badge | `text-xs font-medium` |

No uppercase-tracking eyebrows, no `text-4xl`+ headings, no centred page titles.

## 4. Space, radius, surface

**One spacing scale, density 7** (an operations tool, not a brochure). It lives in
`ui/layout.tsx` (`ADMIN_SPACE`) and is already built into every shared block, so a
screen gets it by composing blocks. Screens do not add their own padding, gaps or
`max-w-*` on top; if a screen needs something the scale lacks, change the scale.

| Token | Value | Where it is applied |
|---|---|---|
| Page gutter (sides) | 12px phone, 16px `sm`, 20px `lg` | `(admin)/admin/layout.tsx` (`px-3 sm:px-4 lg:px-5`). `AdminPage` adds none |
| Page top / bottom | 12px phone, 16px `sm` / 40px | `AdminPage` (`pt-3 sm:pt-4 pb-10`); FAB pages add `max-lg:pb-24` |
| Header block to content | 16px | `AdminPage` header `mb-4`; back link to title 4px; title to description 2px |
| Section gap | 16px | `ADMIN_SPACE.stack` (`space-y-4`), grids use `gap-4` |
| Section padding | 16px sides and bottom, 12px above the heading | `AdminSection`; footer `py-2.5` |
| Field rhythm | 16px between fields | `ADMIN_SPACE.fields`, `FieldRow` / `pair` / `trio` (`gap-4`) |
| Label to control | 6px; help and error 4px under it | `FormField`, `ChoiceGroup` |
| Table | 36px header, 40px rows, 12px cell padding, 8px toolbar/footer padding | `DataTable` |
| Card list | 10px x 16px per card, hairlines between; 32px group heading (44px with an `action`) | `MobileCard`, `CardGroup` |
| Empty / error state | 32px above and below, 36px icon | `EmptyState`, `ErrorState` |
| Dialog / sheet | 16px (20px from `md`) sides, 12px (16px from `md`) above the title | `AdminDialog` |
| Sticky save bar | 8px above, 8px or the safe area below | `SaveBar`, the booking link summary bar |

- Use the width. When a form's fields are short (numbers, times, codes, a name and
  a phone), put them side by side: `FieldRow` (two from `sm`) or `FieldRow cols={3}`
  (three from `lg`). When a form has a real companion (its summary, checklist,
  preview, a second short section), put it beside the form from `lg`: `PageSplit`
  or a `lg:grid-cols-[minmax(0,1fr)_Nrem]` grid, and give the page `default` width.
  Never invent content to fill a column.
- Radius (from `--radius: 0.5rem`): `rounded-lg` 8px surfaces (sections, tables, dialogs),
  `rounded-md` 6px controls, choice rows, badges, notices. No pills except avatars.
- One surface: `AdminSection` (white card on grey page, 1px border, hairline shadow).
  **Never nest a bordered box in a section.** Group rows with `ToggleList` (one border,
  `divide-y`) or spacing. A `Notice` is a tinted message, not a box of content.
- One heading per thing: a section never repeats the page title ("Tax (GST)" page,
  "Tax details" section, not "GST"). Help text is one line where it can be.

## 4a. Page layout

`AdminPage` owns the page container. It applies ONE width to the header and the
content together, so the back link, title, tabs, sections and tables share one left
edge. Pages are **left-aligned** against the sidebar, never centred, so that edge is
also identical from page to page. `width` is required.

| `width` | Max | Use for | Pages |
|---|---|---|---|
| `form` | `max-w-3xl` (768px) | A form with nothing to put beside it | Booking rules, Tax, Move booking, Booking details |
| `default` | `max-w-6xl` (1152px) | A form with a side column or two columns of sections, a wide editor, a document preview | **Booking link generator** (form + sticky summary from `xl`), **package editor** and **New package** (form + checklist/preview rail from `lg`), Add/Edit booking (guest and payment side by side), Site settings (branding + contact), Show / hide sections (links + pages), Blog new/edit, Post preview, Ticket preview |
| `full` | `max-w-[90rem]` (1440px) | Every list, table, timetable, gallery, dashboard. **All tables share it** | Today, Schedule, All sailings, Bookings by sailing, Sailing bookings, Recent bookings, Booking links, Packages, Blog, Image gallery |

The **package editor** is ONE page (no tabs): Details, Amenities, Images and Booking
rules stacked in the main column, each saving through its own procedure, with ONE
`SaveBar` that saves whatever is unsaved and a leave guard for unsaved work. From
`lg` a sticky rail holds the checklist (jump links, publish state, Publish) and the
live card preview; below `lg` the checklist becomes a sticky row of section chips
and the preview follows the Details section.

Rules:
- Content fills the page width. A form component never adds `max-w-2xl`/`mx-auto`;
  the page's width is the column, and short fields share rows (4).
- Tabs (`Tabs`/`TabsList`) are the first child of `AdminPage`, so they start on the
  title's left edge; tab panels fill the same width.
- A page-level component that renders its own `AdminPage` (e.g. `BookingPageWrapper`)
  follows the same table.

**Header rule** (built into `AdminPage`, identical everywhere):
- Left: optional back link on its own line, then title with `badge` beside it
  (`StatusBadge`), then description (`max-w-prose`).
- Right: `actions`, their first row centred on the 40px title row, not on the whole
  title + description block. Order: secondary/ghost first, destructive (`DangerButton`)
  next, the ONE primary (default `Button`, default size) last.
- Below `sm`: actions wrap under the description, left-aligned.
- `AdminSection` headers follow the same rule at section scale.

## 4b. Button rows (`ActionBar`)

Every row of buttons is an `ActionBar`; never a hand-made `flex gap-2` of Buttons.
Order comes from the slot, not from JSX order:

| Slot | Holds | Inline position | Stacked position |
|---|---|---|---|
| `destructive` | A `DangerButton` / ConfirmDialog trigger | Far left (`mr-auto`), away from the primary | Bottom |
| `secondary` | Cancel, Back, Clear, Preview | Just before the primary | Middle |
| `primary` | The one safe primary (`SubmitButton`, default `Button`) | Right-most | **Top** |

- `layout="inline"` (default): end-aligned row from `sm`; below `sm` every button is
  full width, primary on top. Form footers, section footers, dialog footers.
- `layout="stack"`: always full width, primary on top. Narrow panels, sheets, sidebars:
  anywhere two buttons would not fit on one line. Never let a row wrap into ragged lines.
- `stackFrom="lg"`: inline, but stacked from `lg` up, for a panel that is full width on
  small screens and a narrow column on wide ones (the schedule composer).
- Gap is always 8px. `divider` adds a hairline above when the row closes a form with no
  section footer.
- Long settings-style forms use `SaveBar` instead (sticky, status on the left, buttons in
  one compact row even on phones, because a sticky bar must not eat the screen).
- Page header actions are not an ActionBar; they follow the header rule above.
- Not action rows (leave as they are): toolbars (date nav, filters), share-target grids,
  a single full-width button in a card.

## 4c. Phone patterns

Build phone screens from these; never fork a separate mobile page.

**Lists: DataTable `cards` + `MobileCard`.** Any table with more than three visible
columns becomes a list of cards below `md`. Pass `cards` to the same `DataTable`
(rendering the same rows a second time as `MobileCard`s); CSS shows the cards below
`cardsBelow` (default `md`) and the table from there up. Toolbar, footer, loading
(card skeletons), empty and error states are shared. Keep `hideBelow` on the table for
the `md`..`lg` range.

```tsx
<DataTable
  columns={COLUMNS}
  isLoading={isLoading}
  isEmpty={rows.length === 0}
  empty={<EmptyState ... />}
  toolbar={filters}
  cards={rows.map((row) => (
    <MobileCard
      key={row.id}
      title={row.guest}
      href={`/admin/booking/view/${row.scheduleId}`}
      meta={[`${row.day}, ${row.time}`, row.phone]}
      status={<StatusBadge status={row.status} />}
      value={formatRupees(row.total)}
      menu={<RowMenu row={row} />}
    />
  ))}
>
  {rows.map((row) => <DataRow key={row.id}>...</DataRow>)}
</DataTable>
```

- `MobileCard` is an `<li>` row in a hairline-divided list, not a bordered box.
  Title line (medium), up to three muted `meta` lines (the folded columns), `status`
  badge top-right, `value` (money, seats) under it, one `menu` icon button, or up to two
  `actions` (`size="sm"`) underneath.
- `href` or `onClick` makes the whole card the tap target (stretched link, focus ring
  on the card); `menu`/`actions` stay separately clickable. Use `href` when the row
  opens a page, `onClick` when it opens a sheet.
- Date-grouped lists: `groupRows(rows, (r) => r.dayKey)` then one `CardGroup` per group.
  The group heading sticks under the admin header (`stickyTop="top-12"`; use `top-0`
  inside a sheet or any other scroll container).

```tsx
cards={groupRows(rows, (r) => r.dayKey).map((g) => (
  <CardGroup key={g.key} heading={formatDayKey(g.key, "dateLongWeekday")} meta={`${g.items.length} sailings`}>
    {g.items.map((r) => <MobileCard key={r.id} ... />)}
  </CardGroup>
))}
```

**Safe areas.** The admin root layout exports `viewport: { viewportFit: "cover" }`
(admin only), so `env(safe-area-inset-*)` is real on notched phones. Anything fixed
or sticky to the bottom (the schedule FAB, `SaveBar`, the booking link summary bar,
bottom sheets) pads itself with it.

**Dialogs: `AdminDialog`.** A centred dialog from `md`, a bottom sheet (grab handle,
92dvh max, safe-area padding) on phones, from one Radix dialog switched by CSS: no
hydration flash, survives rotation. Header (`title`, `description`), scrolling body
(`children`), pinned `footer` (always an `ActionBar`; it stacks full width on phones).
Use it for pickers, small forms and detail views. Destructive confirmations stay on
`ConfirmDialog`. `AdminDialogClose asChild` wraps a Cancel button.

**Side panels: `PanelOrSheet`.** A panel that sits inline on wide screens (the Add a
departure composer, a filter column) becomes one `trigger` button that opens it in an
`AdminDialog` sheet below `breakpoint` (default `lg`). The panel is mounted in one place
only, so field ids never duplicate. Pass children as a function to adapt:

```tsx
<PanelOrSheet
  title="Add a departure"
  trigger={<Button className="w-full"><Plus className="mr-1.5 size-4" />Add a departure</Button>}
  footer={({ close }) => <ActionBar layout="stack" primary={...} destructive={...} />}
>
  {({ inSheet }) => (inSheet ? <ComposerFields /> : <AdminSection title="Add a departure">...</AdminSection>)}
</PanelOrSheet>
```

In the sheet: drop your own `AdminSection` frame (the sheet has the title), put actions
in `footer` with `layout="stack"`, and call `close()` after a successful save.

## 5. Density

**Tables** (`DataTable`): 36px header on `bg-muted`, 40px rows, `px-3`, `text-sm`. Money
and counts right-aligned (`numeric`). Hide low-value columns under `sm`/`md`/`lg` with
`hideBelow` and fold their data into the first cell as a muted second line (see
`BookingLinkTable`). Row actions are ghost icon buttons with `title` + `aria-label`,
right-aligned, last column. Never shrink text below 12px for mobile (no `text-[9px]`).

**Forms**: label above, help under the control, error under that. No
placeholder-as-label. Short fields share a row (`FieldRow`, see 4); a long text field
or textarea takes the full width. A currency or path goes in `prefix` ("₹",
"/package/"), a unit in `suffix` ("minutes", "%").

## 6. Motion

Crisp and rare. Motion only confirms an action or shows a state change.

| What | Spec |
|---|---|
| Button press | `scale(0.98)`, 120ms `--ease-out` (global rule, all shadcn buttons) |
| Hover / selected colour | `transition-colors duration-150` |
| Dialog / sheet / dropdown | shadcn defaults (fade + zoom 95, 200ms). Don't add more |
| `AdminDialog` on phones | Slides up from the bottom, 250ms `cubic-bezier(0.32,0.72,0,1)`, out 200ms |
| Skeleton | `animate-pulse` (shadcn Skeleton) |
| Pending | `Loader2 animate-spin` inside the button that triggered it |

Curves: `--ease-out: cubic-bezier(0.23,1,0.32,1)`, `--ease-in-out: cubic-bezier(0.77,0,0.175,1)`.
Nothing over 250ms. Never `ease-in`, never `transition-all`, never animate layout
properties, no page-load choreography, no stagger on table rows, no animation on
keyboard-driven actions. `prefers-reduced-motion: reduce` collapses all transitions and
animations globally (spinners excepted) and removes the press scale.

## 7. States (every screen has all of them)

| State | Pattern |
|---|---|
| Loading a form | `SectionSkeleton` in the form's shape. No centred page spinner |
| Loading a list | `DataTable isLoading` (skeleton rows) |
| Empty | `EmptyState` with icon, what would be here, and the action that adds one |
| Query failed | `ErrorState` with `error.message` and `onRetry={refetch}`, in place of the content |
| Field invalid | `FormField error=` (red text + icon under the control, `aria-invalid`) |
| Form-level / server refusal | `FormError` (or `SaveBar error=`) above the save button, plus the toast |
| Saving | `SubmitButton`/`SaveBar pending`: disabled, spinner, "Saving" |
| Success | `react-hot-toast` success, one short sentence: "Package settings saved." |
| Destructive | `DangerButton` trigger, `ConfirmDialog` with verb + object |

Toasts are for transient confirmation; errors that need reading also stay on screen.

## 8. Components (`@/components/admin/ui`)

| Component | Props | Rule |
|---|---|---|
| `AdminPage` | `title, badge?, description?, actions?, back?: {href,label}, width: form\|default\|full` | Wrap every admin page. Width per 4a. One primary action, last in `actions`. Server-safe |
| `AdminSection` | `title?, description?, actions?, footer?, flush?, id?` | The only card. `flush` for an edge-to-edge table inside. `footer` takes an `ActionBar` |
| `ActionBar` | `primary?, secondary?, destructive?, layout?: inline\|stack, stackFrom?: lg\|xl, divider?` | Every row of buttons (4b). Server-safe |
| `FormField` | `id, label, help?, error?, optional?, prefix?, suffix?, children` | Exactly one control child; it gets `id`/`aria-describedby`/`aria-invalid` via Slot. With RHF `Controller`, put FormField inside `render`. `prefix` is joined to the front of the control (aria-hidden) |
| `FieldRow` | `cols?: 2\|3, children` | Short fields side by side: two from `sm`, three from `lg` |
| `PageSplit` | `aside, asideWidth?: sm\|md\|lg, asideFirst?, sticky?, children` | Main column + sticky side column from `lg`. The side column holds something the screen already has (summary, checklist, preview, help) |
| `ADMIN_SPACE` | `stack, fields, pair, trio` | The spacing scale's layout classes (4) |
| `Notice` | `tone?: info\|warning\|danger, title?, children?, action?, live?` | An inline message about what it sits next to (link expiry, missing images, over capacity). `live` when it appears in response to input. Not for field errors (`FormError`) or results (toast) |
| `FieldError` / `FormError` | `children` | Field-level / form-level message. Render nothing when empty |
| `ChoiceGroup` | `name, legend, help?, error?, value, onChange, options: {value,label,description?,addon?}[], disabled?` | 2-4 exclusive choices that need a sentence. `addon` for the "Custom: [n] hours" input |
| `ToggleRow` / `ToggleList` | `id, label, description?, checked, onCheckedChange, disabled?` | Boolean settings. Description states the consequence. Always inside a `ToggleList` |
| `StatusBadge` | `status: StatusKey, label?` | Booking, schedule, link statuses and VISIBLE/HIDDEN. Pass the Prisma enum value directly |
| `ToneBadge` | `tone: neutral\|brand\|success\|warning\|danger\|info, icon?, children` | Any other tag (payment mode, category) |
| `EmptyState` | `icon?, title, description?, action?` | Server-safe |
| `ErrorState` | `title?, description?, onRetry?, retrying?` | |
| `SectionSkeleton` | `sections?, rows?` | Form loading |
| `DataTable` | `columns: {key,header,align?,hideBelow?,className?,srOnly?}[], isLoading?, skeletonRows?, isEmpty?, empty?, error?, toolbar?, footer?, bounded?, caption?, cards?, cardsBelow?: sm\|md\|lg` | Every list. Children are `DataRow`s. `bounded` (default) caps height at md+ so the header sticks. `cards`: phone rendering (4c) |
| `MobileCard` | `title, meta?: ReactNode[], status?, value?, menu?, actions?, href?, onClick?, label?, selected?` | One row as a card below `md` (4c). An `<li>`. Server-safe |
| `CardGroup` / `groupRows` | `heading, meta?, action?, stickyTop?, children` / `(rows, keyOf) => {key, items}[]` | Date-grouped card lists with a sticky heading. `action` (one small button, `-mr-4 min-h-11`) makes the heading 44px so it is a real tap target |
| `AdminDialog` | `trigger?, title, description?, children, footer?, size?: sm\|md\|lg\|xl, open?, onOpenChange?, hideClose?, onOpenAutoFocus?, onCloseAutoFocus?` | Dialog on md+, bottom sheet on phones. Footer = `ActionBar`. A picker whose trigger unmounts on pick uses `onCloseAutoFocus` (`preventDefault()`, then focus the next field) so focus never drops to `<body>` |
| `PanelOrSheet` | `trigger, title, description?, children \| ({inSheet, close}) => node, footer?, breakpoint?: md\|lg, open?, onOpenChange?` | Inline side panel on wide screens, button + sheet below `breakpoint` |
| `DataRow` / `DataCell` | row: `selected?`; cell: `align?, hideBelow?, numeric?` | Match each cell's `hideBelow` to its column |
| `ConfirmDialog` | `trigger?, title, description?, children?, confirmLabel, pendingLabel?, tone?, onConfirm, pending?, open?, onOpenChange?` | Every delete/cancel/block/move. Pass `mutateAsync` so it stays open and spins until done, and stays open on error |
| `DangerButton` | Button props | The resting look of a destructive trigger |
| `SubmitButton` | Button props + `pending?, pendingLabel?` | Any button that fires a mutation |
| `SaveBar` | `pending, dirty?, error?, label?, pendingLabel?, onSave?, secondary?, status?, disabled?` | End of every long form; sticky to the viewport bottom. `status` replaces the saved text (the blog's Draft/Published select) |

Copy rules for these: titles are questions naming the object ("Delete the 18:30 sunset
cruise on 12 Oct?"); confirm labels are verb + object ("Delete departure"), never
"Confirm changes"; empty states say how to fill them.

## 9. Replace on sight

| Old pattern | New |
|---|---|
| `HeaderTitleDescription`, hand-rolled `<header><h1 className="text-3xl font-bold">` | `AdminPage` (keep `HeaderTitleDescription` itself: the public site imports it) |
| `Card > CardHeader > CardTitle/CardDescription > CardContent` in admin forms | `AdminSection` |
| `<Label/><Input className="mt-1.5"/><p className="... text-red-500">` | `FormField` |
| hand-rolled radio rows (`Choice`) | `ChoiceGroup` |
| `<label className="flex ... rounded-lg border p-3"><Checkbox/>...` | `ToggleRow` in `ToggleList` |
| local `StatusBadge`, `bg-green-100 text-green-700` / `bg-red-800` status colours | `StatusBadge` |
| `<div className="flex items-center justify-center py-16"><Loader2/>` | `SectionSkeleton` / `DataTable isLoading` |
| `{isPending ? <><Loader2/>Saving</> : "Save"}` | `SubmitButton` / `SaveBar` |
| `Dialog` + red `DialogTitle` + "Confirm changes" for deletes; destructive with no confirm | `DangerButton` + `ConfirmDialog` |
| `buttonVariants` `destructiveOutline`, `dangerLink`, `confirm`, `greenFlag` | `DangerButton` / default / ghost |
| `max-sm:text-[9px]` table text | `hideBelow` + folded second line |
| `<div className="flex justify-end gap-2"><Button/><SubmitButton/></div>`, `flex-wrap justify-between` button rows | `ActionBar` |
| a form or tab wrapped in `max-w-2xl` / `mx-auto max-w-2xl` | nothing: `AdminPage width="form"` |
| hand-built sticky footer (`sticky bottom-0 ... <SubmitButton>`) | `SaveBar` |
| `<Dialog>` + `DialogContent className="w-[calc(100%-2rem)] ..."` for a picker or small form | `AdminDialog` |
| title + `StatusBadge` squeezed into `title` | `AdminPage badge=` |
| hand-rolled tinted message (`rounded-md bg-warning-subtle px-3 py-2 ... <AlertTriangle/>`) | `Notice tone="warning"` |
| a local "₹" / "/package/" wrapper around an input | `FormField prefix=` |
| `space-y-5`/`space-y-6`/`gap-6` between sections or fields, `sm:px-5`, `py-10` empty states | nothing: the blocks already carry the scale (4) |
| a short-field form stranded in one narrow column | `FieldRow`, or a side column with `PageSplit` |
