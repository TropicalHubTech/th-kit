/** The picture a shared link shows. Drawn to an image at build, so it can only use inline styles. */
export function SocialCard({ logo, lines }: { logo: string; lines: readonly string[] }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "72px 80px 88px",
        background: "#10312B",
        color: "#FDF5EB",
        fontFamily: "Libre Baskerville",
      }}
    >
      <div style={{ display: "flex", alignItems: "center" }}>
        <img src={logo} width={330} height={50.5} alt="" />
        <div
          style={{
            display: "flex",
            marginLeft: 26,
            paddingLeft: 26,
            borderLeft: "1px solid rgba(253,245,235,.38)",
            fontSize: 34,
          }}
        >
          THKit
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", fontSize: 96, lineHeight: 1.1 }}>
        {lines.map((line) => (
          <div key={line} style={{ display: "flex", letterSpacing: "-0.03em" }}>
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}
