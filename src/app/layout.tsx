import { BRAND_NAME, MARK } from "@/lib/brand";
import "./globals.css";
export const metadata = {
  title: BRAND_NAME + " · Wallet analysis & launch rehearsal",
  icons: { icon: "data:image/svg+xml," + encodeURIComponent(MARK) },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
