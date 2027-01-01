import { Suspense } from "react";
import { ConvexAuthNextjsServerProvider } from "@/lib/convexAuth";

export default function ConvexClientProvider({ children }) {
  return (
    <Suspense>
      <ConvexAuthNextjsServerProvider>{children}</ConvexAuthNextjsServerProvider>
    </Suspense>
  );
}
