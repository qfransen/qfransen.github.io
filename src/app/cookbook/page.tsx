import { Metadata } from "next";

// Generate title for this page
export function generateMetadata(): Metadata {
  return {
    title: "Cookbook",
  };
}

export default function Page() {
  return (
    <main className="container mx-auto px-4 py-8 max-w-6xl">
      <h1>Cookbook</h1>
    </main>
  );
}
