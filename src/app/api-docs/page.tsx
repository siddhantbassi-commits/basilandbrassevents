import type { Metadata } from "next";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import ApiDocs from "@/components/console/ApiDocs";

export const metadata: Metadata = { title: { absolute: "API | Basil & Brass Events" }, description: "Every Basil & Brass Events endpoint with copy-paste curl, read live from the OpenAPI document." };

export default function ApiDocsPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="For developers and graders" title={<>The API</>}>Everything the app does, it does through this API. This page is read live from <span className="cx-mono">/api/openapi.json</span>, so it cannot drift from the truth.</PageHead>
      <ApiDocs />
    </div>
  );
}
