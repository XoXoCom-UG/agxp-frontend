import { ImageResponse } from "next/og";
import { BRAND_MARK_SVG } from "@/components/layout/brand-logo";

const MARK_SRC = `data:image/svg+xml;base64,${Buffer.from(BRAND_MARK_SVG).toString("base64")}`;

/**
 * The installed app's icon, as a PNG (app/manifest.ts lists them).
 *
 * "any": the mark with its own rounded tile, edge to edge, on transparent.
 * "maskable": Android crops these to a circle, squircle or square, and only
 * the middle 80% is guaranteed to survive — so the mark sits at 60% on a
 * full dark background, the same #060607 as the app.
 */
export function pwaIcon(size: number, maskable: boolean): ImageResponse {
  const mark = Math.round(size * (maskable ? 0.6 : 1));
  return new ImageResponse(
    (
      // next/og lays out with inline styles only; there is no stylesheet here.
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: maskable ? "#060607" : "transparent",
        }}
      >
        <img src={MARK_SRC} width={mark} height={mark} alt="" />
      </div>
    ),
    { width: size, height: size },
  );
}
