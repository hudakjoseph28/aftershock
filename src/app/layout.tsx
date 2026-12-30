import "./globals.css";
export const metadata = {
  title: "Drydock · Launch stress simulator",
  icons: { icon: "/brand/drydock-favicon-32.png" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {children}
        <footer>
          <div className="wrap row">
            <span>
              Drydock is independent and is not affiliated with Meteora.
            </span>
            <a
              href="https://www.tradingview.com/"
              target="_blank"
              rel="noreferrer"
            >
              Charts by TradingView ↗
            </a>
          </div>
        </footer>
      </body>
    </html>
  );
}
