import {BRAND_NAME,MARK} from "@/lib/brand";
import "./globals.css";
export const metadata = {
  title: BRAND_NAME+" · Launch stress simulator",
  icons: { icon: "data:image/svg+xml,"+encodeURIComponent(MARK) },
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
              {BRAND_NAME} is independent and is not affiliated with Meteora.
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
