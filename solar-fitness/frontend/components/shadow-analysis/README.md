# Shadow analysis (screen)

| File | What it is |
|---|---|
| `ShadingSection.tsx` | "Shade on Your Roof" section on the result page |
| `ShadingCard.tsx` | Yearly loss, causes, month chart, warnings |
| `api.ts` | Types and calls, including the heat map and day timeline used by the 3D view |
| `useShading.ts` | Data hook |
| `obstacleNames.ts` | Plain names for obstacle types |

Used by `app/(customer)/check/[checkId]/result/ResultPageContent.tsx`
(customer page and admin review). Calculation: `backend/src/solarfit/shadow/`.
