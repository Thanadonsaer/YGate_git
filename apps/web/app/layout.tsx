import type { Metadata } from "next";
import { PrimeReactProvider } from "primereact/api";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import "./globals.css";
import "@xyflow/react/dist/style.css";
import "leaflet/dist/leaflet.css";
import "react-leaflet-cluster/dist/assets/MarkerCluster.css";
import "react-leaflet-cluster/dist/assets/MarkerCluster.Default.css";

export const metadata: Metadata = {
  title: "YGATE Solar SCADA",
  description: "Solar plant monitoring platform",
};

// Runs before first paint so a dark-mode user never sees a white flash:
// saved theme, else the OS preference; also restores the saved language tag.
const PREPAINT = `try{var t=localStorage.getItem("ygate.theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t;if(localStorage.getItem("ygate.lang")==="en")document.documentElement.lang="en"}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the pre-paint script sets data-theme / lang before React hydrates.
    <html lang="th" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
      </head>
      <body>
        <PrimeReactProvider value={{ unstyled: true }}>
          {children}
        </PrimeReactProvider>
      </body>
    </html>
  );
}
