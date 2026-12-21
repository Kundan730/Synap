import { ImageResponse } from "next/og";

export const alt =
  "Synap - a live AI learning workspace with a visual whiteboard and chat";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          padding: "48px 56px",
          background:
            "linear-gradient(135deg, #f8fafc 0%, #eef2ff 58%, #e8eaff 100%)",
          color: "#0f172a",
          fontFamily: "Arial, sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "54%",
            paddingRight: 36,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 22,
                background: "#211f63",
                color: "white",
                fontSize: 29,
                fontWeight: 700,
              }}
            >
              ✳
            </div>
            <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: -0.8 }}>
              Synap
            </div>
          </div>

          <div
            style={{
              display: "flex",
              marginTop: 36,
              color: "#4f46e5",
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: 2.2,
            }}
          >
            VOICE-FIRST AI LEARNING
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              marginTop: 14,
              fontSize: 51,
              lineHeight: 1.08,
              fontWeight: 700,
              letterSpacing: -2.1,
            }}
          >
            <span>Real-Time Visual</span>
            <span style={{ color: "#4338ca" }}>Intelligence</span>
            <span>for Learning</span>
          </div>
          <div
            style={{
              display: "flex",
              maxWidth: 530,
              marginTop: 20,
              color: "#475569",
              fontSize: 20,
              lineHeight: 1.4,
            }}
          >
            Talk it through. See ideas take shape on a live, interactive board.
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              alignSelf: "flex-start",
              marginTop: 28,
              padding: "12px 20px",
              borderRadius: 999,
              background: "#171846",
              color: "white",
              fontSize: 16,
              fontWeight: 600,
            }}
          >
            Learn together, live <span style={{ marginLeft: 10 }}>→</span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "46%",
            height: 430,
            padding: 12,
            border: "1px solid #cbd5e1",
            borderRadius: 26,
            background: "#ffffff",
            boxShadow: "0 24px 60px rgba(30, 41, 59, 0.16)",
            transform: "rotate(1.5deg)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              height: 36,
              padding: "0 10px",
              gap: 7,
              borderBottom: "1px solid #e2e8f0",
              color: "#64748b",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <span style={{ width: 9, height: 9, borderRadius: 5, background: "#fb7185" }} />
            <span style={{ width: 9, height: 9, borderRadius: 5, background: "#fbbf24" }} />
            <span style={{ width: 9, height: 9, borderRadius: 5, background: "#34d399" }} />
            <span style={{ marginLeft: 10 }}>SYNAP · LIVE SESSION</span>
          </div>

          <div style={{ display: "flex", flex: 1, gap: 12, paddingTop: 12 }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: 17,
                border: "1px solid #e2e8f0",
                borderRadius: 16,
                background: "#fcfdff",
              }}
            >
              <div
                style={{
                  display: "flex",
                  color: "#1e293b",
                  fontSize: 16,
                  fontWeight: 700,
                }}
              >
                How a neural network learns
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flex: 1,
                  marginTop: 12,
                  borderRadius: 12,
                  background:
                    "radial-gradient(circle, #dbeafe 1px, transparent 1.5px)",
                  backgroundSize: "16px 16px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <span style={nodeStyle}>Input</span>
                    <span style={nodeStyle}>Data</span>
                  </div>
                  <span style={{ color: "#818cf8", fontSize: 26 }}>→</span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 96,
                      height: 78,
                      border: "2px solid #6366f1",
                      borderRadius: 14,
                      background: "#eef2ff",
                      color: "#312e81",
                      fontSize: 13,
                      fontWeight: 700,
                    }}
                  >
                    Hidden layer
                  </div>
                  <span style={{ color: "#818cf8", fontSize: 26 }}>→</span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 68,
                      height: 46,
                      border: "2px solid #a5b4fc",
                      borderRadius: 12,
                      background: "white",
                      color: "#4338ca",
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    Output
                  </div>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  marginTop: 12,
                  padding: "9px 12px",
                  borderRadius: 10,
                  background: "#eef2ff",
                  color: "#4338ca",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Live board · diagrams · code · math
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                width: 142,
                padding: 13,
                border: "1px solid #e2e8f0",
                borderRadius: 16,
                background: "#f8fafc",
              }}
            >
              <div style={{ display: "flex", color: "#334155", fontSize: 13, fontWeight: 700 }}>
                Tutor chat
              </div>
              <div style={chatBubbleStyle}>Let’s map the idea.</div>
              <div style={{ ...chatBubbleStyle, background: "#eef2ff", color: "#3730a3" }}>
                Here’s how it connects.
              </div>
              <div style={{ display: "flex", flex: 1 }} />
              <div
                style={{
                  display: "flex",
                  height: 32,
                  alignItems: "center",
                  padding: "0 9px",
                  border: "1px solid #dbe2ed",
                  borderRadius: 9,
                  background: "white",
                  color: "#94a3b8",
                  fontSize: 10,
                }}
              >
                Ask a follow-up...
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}

const nodeStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: 56,
  height: 34,
  border: "1px solid #a5b4fc",
  borderRadius: 10,
  background: "white",
  color: "#4338ca",
  fontSize: 11,
  fontWeight: 600,
} as const;

const chatBubbleStyle = {
  display: "flex",
  marginTop: 13,
  padding: "9px 10px",
  borderRadius: 10,
  background: "white",
  color: "#475569",
  fontSize: 10,
  lineHeight: 1.35,
} as const;
