import { ImageResponse } from "next/og";

import { siteConfig } from "@/config/site";

export const alt = `${siteConfig.name} — ${siteConfig.tagline}`;
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "68px 76px",
          backgroundColor: "#121216",
          backgroundImage:
            "radial-gradient(circle at 85% 18%, rgba(86, 180, 255, 0.20), transparent 42%), radial-gradient(circle at 16% 85%, rgba(166, 124, 255, 0.18), transparent 45%)",
          color: "#F3F3F7",
          fontFamily: "sans-serif",
        }}
      >
        {/* Top brand row */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "20px" }}>
            <div
              style={{
                width: "68px",
                height: "68px",
                borderRadius: "20px",
                backgroundColor: "#1B1B24",
                border: "2px solid rgba(166, 124, 255, 0.42)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
                <path
                  d="M7 19V5h5.5a4 4 0 0 1 0 8H7"
                  stroke="#A67CFF"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="18.5" cy="6.5" r="2.2" fill="#56B4FF" />
              </svg>
            </div>

            <div style={{ display: "flex", alignItems: "baseline", gap: "10px" }}>
              <span
                style={{
                  fontSize: "34px",
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  color: "#F5F5FA",
                }}
              >
                ChatPhoton
              </span>
              <span
                style={{
                  fontSize: "34px",
                  fontWeight: 700,
                  color: "#A67CFF",
                }}
              >
                AI
              </span>
            </div>
          </div>

          <div
            style={{
              padding: "10px 20px",
              borderRadius: "999px",
              backgroundColor: "rgba(86, 180, 255, 0.12)",
              border: "1px solid rgba(86, 180, 255, 0.35)",
              color: "#7CC4FF",
              fontSize: "20px",
              fontWeight: 600,
            }}
          >
            chatphoton.ai
          </div>
        </div>

        {/* Center headline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "22px",
            maxWidth: "960px",
          }}
        >
          <div
            style={{
              fontSize: "68px",
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
              color: "#FFFFFF",
            }}
          >
            Your Intelligence. One Interface.
          </div>
          <div
            style={{
              fontSize: "28px",
              lineHeight: 1.45,
              color: "#A8A8B8",
              maxWidth: "880px",
            }}
          >
            Multi-model AI workspace uniting Google Gemini, uncensored cloud
            models, live web search, and multimodal file intelligence.
          </div>
        </div>

        {/* Bottom capability pills */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          {[
            "Gemini 2.5 & 3.x",
            "Direct Cloud Models",
            "Vision, PDF & Web Search",
            "Bilingual EN & AR (RTL)",
          ].map((pill) => (
            <div
              key={pill}
              style={{
                padding: "12px 22px",
                borderRadius: "14px",
                backgroundColor: "#1B1B24",
                border: "1px solid rgba(255, 255, 255, 0.10)",
                color: "#DFDFE8",
                fontSize: "20px",
                fontWeight: 600,
              }}
            >
              {pill}
            </div>
          ))}
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
