export const metadata = { title: "Curtain Call", description: "RSVP and headcount desk for Basil & Brass Events" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
