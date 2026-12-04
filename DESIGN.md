# Foodle design system

## References

- [Combined System & Frontend Documentation](../FoodleSystem%20Combined%20System%20%26%20Frontend%20Documentation.docx) defines the roles, draft ERD and screen flows. The grayscale screens specify layout, not final color.
- [Groupmate wireframes](../../Uploaded%20from%20groupmate/) inform the table welcome, kitchen tickets, floor grid and management dashboard.
- [NodeDR Restaurant POS Design System](https://github.com/Raktim94/nodedr-restaurant-pos/blob/master/DESIGN_SYSTEM.md) informs the restrained surfaces, visible focus, kitchen tickets and KPI grid. Foodle uses the [requested Color Hunt palette](https://colorhunt.co/palette/a14646da6556eb895bfdb773) instead of violet and retains two horizontal navigation bars rather than NodeDR's sidebar. No third-party UI code or assets were imported.

## Shared shell

The first bar switches workspaces in the operator views. On the customer page it shows only the Foodle brand. The second bar exposes actions for the active workspace. Guest ordering at `/order` (or `/order?table=TABLE_TOKEN`) has no operator navigation, account identity, or login prompt. Keep focus clearly visible and do not use color as the only indicator of an order state. Both bars wrap at narrow widths.

Use one primary work area and one quiet context column. At 720 px and below, stack the context below the work area. The kitchen stages use two columns except on small phones.

## Visual tokens

| Role | Value |
|---|---|
| Background | `#fff7ee` |
| Panel | `#ffffff` |
| Text | `#38221e` |
| Border | `#ecd5c7` |
| Primary | `#a14646` |
| Coral accent | `#da6556` |
| Apricot accent | `#eb895b` |
| Gold accent | `#fdb773` |
| Focus | `#813636` |
| Panel radius | `12px` |

Customer opens at a table welcome, with menu search and a persistent cart shortcut on mobile. Staff uses a four-stage kitchen board and a separate floor grid and checkout; on mobile the lanes stack. Admin puts confirmed collections first and separates the cash/QR breakdown from sales and fees. Use the shared tokens in `public/service.css` and preserve reduced-motion behavior.
