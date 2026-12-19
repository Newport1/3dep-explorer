import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const querySchema = z.object({
  lat: z.number().gte(-80).lt(84),
  lon: z.number().gte(-180).lte(180),
  radiusM: z.number().gt(10).lte(5000),
});

export const queryCoverage = createServerFn({ method: "POST" })
  .validator(querySchema)
  .handler(async ({ data }) => {
    const { buildCoverageCard } = await import("./coverage.server");
    return buildCoverageCard(data.lat, data.lon, data.radiusM);
  });

export const geocodeQuery = createServerFn({ method: "POST" })
  .validator(z.object({ q: z.string().min(2).max(120) }))
  .handler(async ({ data }) => {
    const { geocodePlace } = await import("./coverage.server");
    return geocodePlace(data.q);
  });
