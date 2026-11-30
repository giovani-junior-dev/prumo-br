import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { CABECALHOS_SEGURANCA } from "../src/lib/cabecalhos";

describe("cabeçalhos de segurança (spec 14, item 14)", () => {
  it("CABECALHOS_SEGURANCA tem os 5 cabeçalhos previstos", () => {
    expect(Object.fromEntries(CABECALHOS_SEGURANCA.map((h) => [h.key, h.value]))).toEqual({
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });

  it("nextConfig.headers() aplica os 5 em /:path*", async () => {
    const headers = await nextConfig.headers!();
    expect(headers).toEqual([{ source: "/:path*", headers: CABECALHOS_SEGURANCA }]);
  });
});
