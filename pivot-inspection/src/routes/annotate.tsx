import { createFileRoute } from "@tanstack/react-router";

import { AnnotationEditor } from "@/components/AnnotationEditor";
import { SiteHeader } from "@/components/SiteHeader";

export const Route = createFileRoute("/annotate")({
  head: () => ({
    meta: [
      { title: "Annotation editor – PIVOT" },
      {
        name: "description",
        content: "Verify engineering drawing annotations for the PIVOT dataset.",
      },
    ],
  }),
  component: AnnotatePage,
});

function AnnotatePage() {
  return (
    <div className="pivot">
      <SiteHeader />
      <AnnotationEditor />
    </div>
  );
}
