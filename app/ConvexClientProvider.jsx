"use client";

import { LocalConvexProvider } from "@/lib/localConvex";

export default function ConvexClientProvider({ children }) {
  return <LocalConvexProvider>{children}</LocalConvexProvider>;
}
