import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const fetchTerrainPreview = createServerFn({ method: "POST" })
  .validator(
    z.object({
      lat: z.number().gte(-80).lt(84),
      lon: z.number().gte(-180).lte(180),
      radiusM: z.number().gt(10).lte(5000),
    }),
  )
  .handler(async ({ data }) => {
    const { fetchHeightmap } = await import("./heightmap.server");
    return fetchHeightmap(data.lat, data.lon, data.radiusM);
  });
