# Genesis — Energy Dashboard

## Overview
A precision energy-monitoring interface for operators and managers overseeing multiple energy sites. The aesthetic is modern, industrial, and quietly confident: clear numerical hierarchy, generous spacing, restrained surfaces, and an emphasis on live operating conditions. High information density is balanced by breathing room.

The primary experience is a fleet-level overview with a drill-down into an individual Site Dashboard. Each site has its own real-time Energy Flow visualization, operating status, energy statistics, and financial indicators. The design must support different site configurations, including energy storage systems (ESS/BESS), utility grids, facility loads, and optional solar PV.

Use the supplied reference image as inspiration for the information hierarchy and energy-flow concept, not as a pixel-for-pixel template. Create original illustrations and layout details consistent with the Genesis design system.

## Colors
- **Primary** (#E36414): Brand orange — selected navigation, primary actions, interactive highlights, active chart series, and active energy-flow paths.
- **Primary Hover** (#F4782A): Slightly lighter orange for filled primary controls; retain the dark foreground for readable contrast.
- **Primary Active / Link** (#AD4408): Dark orange for pressed/outlined controls and normal-size interactive text on light surfaces.
- **Primary Subtle** (#FFF1E7): Pale orange for selected rows, tinted badges, and selected filter backgrounds.
- **Secondary** (#20970B): Secondary energy series, such as solar generation, when present; label series explicitly.
- **Neutral** (#9C9C9C): Decorative muted elements, inactive states, and disabled controls. Use Text Secondary for essential muted text.
- **Background** (#FAFAFA): Page background, light warm gray.
- **Surface** (#FFFFFF): Cards, panels, modals, nav backdrop.
- **Diagram Background** (#F5F6F7): Soft neutral canvas for Energy Flow.
- **Text Primary** (#0A0A0A): Headings, body text, primary labels — near-black.
- **On Primary** (#0A0A0A): Text/icons on the main orange fill. Do not use small white text on #E36414.
- **Text Secondary** (#6B6B6B): Descriptions, metadata, secondary labels.
- **Border** (#E8E8EC): Card borders, dividers, input borders — subtle and recessive.
- **Success** (#10B981): Healthy communications, normal status, and confirmations.
- **Warning** (#F59E0B): Warnings and degraded operating states.
- **Error** (#EF4444): Alarms, faults, destructive actions, and validation errors.
- **Inactive Flow** (#D9DDE2): Idle or inactive energy connections.
- **Unknown / Offline** (#6B7280): Unavailable or disconnected telemetry.

Keep orange as the dominant interface accent, not the page background. Use semantic status colors only for their designated meanings. Status badges must include a readable text label and icon; use darker foregrounds on light semantic tints when necessary for contrast.

## Typography
- **Display Font**: General Sans — loaded from Fontshare.
- **Body Font**: DM Sans — loaded from Google Fonts.
- **Code Font**: JetBrains Mono — loaded from Google Fonts.

Display and heading text uses General Sans at bold weight with tight letter spacing (-0.03em to -0.04em). Body and UI text uses DM Sans at regular and medium weights. Code blocks, API keys, and CLI commands use JetBrains Mono at regular weight. Include a suitable Thai-capable fallback if localization is enabled.

Type scale: Display 72px, Headline 60px, Site title 28–32px, Section heading 24–32px, Subhead 20–24px, Body 15px, Small 13px, Caption 12px, Overline 11px uppercase.

Dashboard numbers use tabular numerals for stable alignment during updates. Primary power and KPI values use 28–36px semibold type, secondary values use 22–28px, and units use 13–16px medium or regular type. Keep values more prominent than their units.

## Elevation
This design uses minimal shadows. Cards rest flat with a 1px border and gain a subtle shadow on hover (0 8px 30px rgba(0,0,0,0.08)) combined with a -2px vertical lift, only when interactive. Primary buttons gain a tinted glow shadow on hover (0 4px 12px rgba(227,100,20,0.25)). The nav uses backdrop-blur rather than a shadow to convey elevation. Dropdowns and popovers use shadow-lg. Focus states use a 3px visible orange ring (0 0 0 3px rgba(227,100,20,0.35)) with a dark-orange focus border or outline.

## Components
- **Buttons**: Primary uses orange fill with near-black text, 6px radius, medium weight. Secondary uses transparent background with 1px border, same radius. Ghost has no border or background, just text color change on hover. Destructive uses red semantic styling with sufficient contrast. Sizes: small (32px), medium (38px), large (44px).
- **Cards**: White surface, 1px subtle border, 12px radius, overflow hidden. Site cards include site name, communication status, last update, current power, and applicable energy KPIs. Use a subtle hover lift only for clickable cards. Static dashboard metric cards must remain flat. Transition duration 200ms.
- **Inputs**: 1px subtle border, surface background, 6px radius, 10px vertical and 14px horizontal padding, 14px font size. Focus: orange border and visible focus ring. Error: red border with accompanying error text.
- **Chips**: Filter chips use rounded-full (pill shape), neutral background, gray text, 4px vertical and 12px horizontal padding, 12px font size. Active filters use Primary Subtle with Primary Active text. Status chips use semantic colors and explicit labels.
- **Lists / Tables**: Stacked rows with 1px dividers, 12px vertical and 16px horizontal padding. Hover is subtle; selected rows use Primary Subtle. Right-align numeric columns and keep units consistent.
- **Checkboxes**: 20px size, 4px radius, gray-200 unchecked, orange checked with a dark checkmark. Use separate labeled switches for on/off settings.
- **Tooltips**: Accessible on hover, focus, and touch; explain metric definitions, units, time ranges, and data sources. Avoid relying on native title attributes for essential information.
- **Navigation**: Sticky top navigation with backdrop-blur, 56px height, 1px bottom border. Desktop may use a collapsible sidebar for Overview, Sites, Alarms, and Reports; mobile uses a drawer. Active site/navigation item has orange accent and subtle fill.
- **Search**: Search and filter sites by name, identifier, and communication status. Global search may use Cmd/Ctrl+K. Show clear empty and no-results states.
- **Metric Cards**: Label, prominent numeric value, smaller unit, and optional period or comparison. Do not add trend arrows or percentages when a reliable comparison is unavailable.
- **Status Badges**: Normal, Warning, Fault, Offline, and Unknown must be visually distinguishable through label, icon, and semantic color.
- **Charts**: Use orange for the primary series, distinguish secondary series by color, line style, and legend, with subtle grid lines and directly labeled units. Provide interactive tooltips and date filters.

## Site Dashboard

### Purpose and navigation
- Selecting a site from the fleet overview opens its dedicated dashboard, e.g. `/sites/:siteId/dashboard` (illustrative route).
- Show breadcrumb (Sites / Site Name), site selector, site name/code, current site-local time or data timestamp, and a refresh/status indicator.
- The entire page is scoped to the selected site; never aggregate other sites into its live values.
- The dashboard is monitoring-first; do not mix equipment control actions into the primary Energy Flow panel.

### Main layout
Use a wide, two-column hero panel on desktop, with a clear status strip above it. The left side (approximately 60–65%) presents live Energy Flow; the right side (35–40%) presents a structured 2-column KPI summary. This is the defining feature of each Site Dashboard and should be visible early in the page.

```text
Sites / Site Name                     [Site selector] [Last update]
Site Name · Site Code                                [Refresh]

Communication: Normal       ESS status: Discharging      Safe operation: 883 days
┌────────────────────────────────────────────┬───────────────────────────────┐
│ LIVE ENERGY FLOW                            │ SITE PERFORMANCE              │
│                  Facility / Load            │ Monthly average power factor  │
│                    178.3 kW                 │                               │
│                       ▲                     │ Energy Storage (ESS)          │
│                       │                     │ Daily charge   Total charge   │
│            ┌──────────┴──────────┐          │ Daily discharge Total discharge│
│            │   AC distribution   │          │                               │
│            ▲                     ▲          │ Revenue                       │
│         Battery                 Grid        │ Yesterday      Today          │
│   SOC 95%   160.2 kW       Import 18.0 kW   │ This month     Total          │
│   1.03 MWh  Discharging                     │                               │
└────────────────────────────────────────────┴───────────────────────────────┘
Optional: energy trend charts, daily energy summary, recent alarms
```

The diagram shows a conceptual shared electrical bus. Actual connection lines and node placement must reflect the selected site's configured topology; never infer a physical connection from the illustrative layout.

### Status strip
- **Communication status**: Normal / Degraded / Offline / Unknown. Normal uses a green check badge. Show the latest valid data timestamp and clearly identify stale telemetry.
- **Energy storage operation status**: Charging / Discharging / Standby / Fault / Offline / Unknown; display the backend-reported state when authoritative.
- **Safe operation days**: Right-aligned count in days, based on the trusted site safety/operation record. If unavailable, show `—` rather than estimating it from uptime.
- Status details may open a compact tooltip or panel; avoid adding clutter to the main diagram.

### Live Energy Flow
- Build an original, responsive SVG-based diagram (or an equivalent vector implementation) on a soft neutral background. Use clean, subtle isometric or geometric vector illustrations, not third-party screenshot assets.
- Place **Facility / Load** near the upper-center, **ESS / Battery** near the lower-left, and **Utility Grid** near the lower-right. Connect them through a configured distribution bus using softly rounded paths.
- If Solar PV or additional sources are configured, add their nodes to the diagram and render their actual connections without crowding labels. Hide non-applicable asset nodes; distinguish missing telemetry for assets that do exist.
- Each node has a recognizable illustration, descriptive label, current measured power (kW), and operating state where appropriate. Use text even when the illustrations are visually self-explanatory.
- Show Battery SOC (%) as a compact battery gauge, together with reported stored or available energy in kWh/MWh, explicitly labeled according to the data definition. Do not estimate it from SOC unless the agreed calculation and capacity are known.
- Show Grid mode as Import / Export / Idle, and ESS mode as Charging / Discharging / Standby, alongside current measured power. Node details may link to the asset monitoring view.
- Use consistent line thickness (3–4px), rounded joints, and arrowheads. Active flow uses brand orange (#E36414); muted gray indicates a confirmed idle connection. Offline/unknown connections use dashed muted styling and a label, not an active orange flow.
- Animate a subtle moving marker or dashed highlight along an active path in its measured direction. Flow animation is illustrative, not a quantitative measure of power. Pause when data is invalid or stale; respect reduced-motion preferences and retain static arrowheads.
- Keep numeric labels outside illustrations and avoid overlap at every supported viewport. Maintain clear padding around the outer nodes.

### Flow direction and data rules
| Condition | Visual behavior |
|---|---|
| ESS discharging | ESS → distribution bus; show Discharging and measured magnitude. |
| ESS charging | Distribution bus → ESS; show Charging and measured magnitude. |
| Grid importing | Grid → distribution bus; show Import / Energy purchase. |
| Grid exporting | Distribution bus → Grid; show Export. |
| Solar PV generating (if installed) | Solar PV → distribution bus; show measured generation. |
| Facility consuming | Distribution bus → Facility / Load; show measured consumption. |
| Confirmed idle | Gray connection, no moving marker, zero value only if measured. |
| Offline, unknown, or stale | No active flow; show `—` or clearly timestamped last valid value. |

Normalize power sign conventions from the backend before selecting directions. Use a configurable deadband and freshness threshold based on the site's meter/telemetry configuration. Do not fabricate directions or force power balance; differences may reflect losses, metering boundaries, rounding, or asynchronous samples. Distinguish instant power (kW) from accumulated energy (kWh, MWh, GWh).

### Site performance and KPI summary
A compact two-column metrics grid with section titles and ample vertical whitespace. Use neutral labels and bold near-black numbers; reserve orange highlights for important active/selected values.

| Group | Metric | Presentation / unit |
|---|---|---|
| Power quality | Monthly average power factor | Dimensionless decimal, e.g. 0.98; provide definition via tooltip; use backend-defined aggregation. |
| Energy Storage | Daily charge | kWh or MWh; site-local current day. |
| Energy Storage | Total charge | kWh, MWh, or GWh; agreed cumulative reporting period. |
| Energy Storage | Daily discharge | kWh or MWh; site-local current day. |
| Energy Storage | Total discharge | kWh, MWh, or GWh; agreed cumulative reporting period. |
| Revenue | Revenue yesterday | Configured site currency. |
| Revenue | Daily revenue (today) | Configured site currency. |
| Revenue | Revenue this month | Configured site currency; site-local calendar month. |
| Revenue | Total revenue | Configured site currency; agreed cumulative reporting period. |

Revenue and ESS sections are configuration-dependent. Hide non-applicable groups, and show `—` with an explanation for configured but unavailable metrics. Use the site's currency (e.g. THB or USD), time zone, and reporting boundaries. Revenue must come from the configured tariff/settlement calculation or authoritative backend; do not present estimated savings as realized revenue. Use zero only when verified zero, not as a placeholder for missing data.

### Optional secondary panels
Below the hero, when supported by the site's available data, show:
- **Power & SOC Trend**: Load, grid import/export, ESS charge/discharge and optional solar generation over time; SOC (%) on a clearly labeled separate axis or chart.
- **Energy Summary**: Daily/monthly energy totals and charge/discharge comparison, with consistent energy units and date filters.
- **Recent Alarms**: Time, equipment, severity, and current alarm status.

Keep live flow independent of historical chart range filters. Date changes apply only to the relevant historical panels.

### Responsive behavior
- **Desktop (≥ 1200px)**: Status strip in one row; Energy Flow and KPI summary side by side; hero width adapts to the available content area.
- **Tablet (768–1199px)**: Stack flow and KPI summary when the available width becomes cramped; retain a two-column metrics grid.
- **Mobile (< 768px)**: Stack the header and status badges; show a simplified compact SVG with readable node labels and directional arrows; let metrics wrap to one or two columns without horizontal page scrolling.
- Keep the point of loading stable, with skeletons matching final layout. Re-render values without shifting illustrations or resetting focus.
- Display an accessible connection-state message and retry action if the dashboard cannot retrieve data. Do not mask stale values as current live readings.

## Spacing
- Base unit: 4px
- Scale: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96px
- Component padding: small 8×12, medium 10×16, large 12×24
- Section spacing: 32px mobile, 48px tablet, 64px desktop
- Container max width: 1280px for standard pages; Site Dashboard may expand to 1600px within the main content region, with responsive horizontal padding (16–24px)
- Card grid gap: 20–24px; status/KPI internal gap: 12–24px

## Border Radius
- 4px: Tags, badges, inline code
- 6px: Buttons, inputs, selects
- 8px: Metadata cards, dropdowns, compact panels
- 12px: Site cards, dashboard hero, search bar, featured sections
- 9999px: Avatars, status dots, pill badges

## Do's and Don'ts
- Do use #E36414 as the primary brand accent for interaction, selected states, charts, and active energy flow; keep numeric values and ordinary text neutral.
- Do maintain the 4px spacing grid for all padding, margins, and gaps.
- Do use General Sans for headings and DM Sans for body, with suitable language fallbacks.
- Do keep site cards and the dashboard hero at 12px radius and buttons/inputs at 6px.
- Do test foreground/background contrast, keyboard focus, tooltips, and reduced-motion behavior; use a separately validated palette if dark mode is supported.
- Do display site-specific data with correct units, timestamps, semantic status labels, and explicit unavailable/stale states.
- Do use original functional vector illustrations for energy assets and arrowheads to communicate actual flow directions.
- Don't use pure black (#000000) or pure white (#FFFFFF) for ordinary text; use defined foreground values.
- Don't use small white text on the main orange fill; use On Primary or a darker accessible orange text variant on light surfaces.
- Don't add decorative gradients, excessive ornamentation, or unrelated illustrations.
- Don't use heavy shadows on static elements; reserve shadow elevation for interactive hover/focus states.
- Don't use more than two font weights on a single screen.
- Don't place more than one primary filled orange button in the same view section.
- Don't use color or animation alone to convey operational status, energy direction, or data quality.
- Don't hard-code values from the reference image; they are illustrative, not production site data.
