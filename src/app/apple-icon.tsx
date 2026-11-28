import { ImageResponse } from "next/og";

export const size = {
  width: 180,
  height: 180,
};

export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#121216",
          backgroundImage:
            "radial-gradient(circle at 76% 24%, rgba(86, 180, 255, 0.28), transparent 48%)",
          borderRadius: "40px",
          border: "3px solid rgba(166, 124, 255, 0.35)",
        }}
      >
        <svg
          width="116"
          height="116"
          viewBox="0 0 24 24"
          fill="none"
        >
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
    ),
    {
      ...size,
    },
  );
}
