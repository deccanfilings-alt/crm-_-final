import type { MetadataRoute } from "next";

// Lets staff add the CRM to a phone's Home Screen. iPhones only allow alerts
// with the CRM closed (web push) for sites added this way. docs/notifications.md.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Deccan Filings CRM",
    short_name: "DF CRM",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/branding/deccan-filings-icon-128.png", sizes: "128x128", type: "image/png" },
    ],
  };
}
