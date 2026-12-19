import Link from "next/link";
import Logo from "./Logo";

const FOOTER_SECTIONS = [
  {
    title: "Product",
    links: [
      { label: "Live Sessions", href: "/session" },
      { label: "Upload Documents", href: "/upload" },
      { label: "Dashboard", href: "/dashboard" },
      { label: "Analytics", href: "/analytics" },
    ],
  },
  {
    title: "Explore",
    links: [
      { label: "Features", href: "/#features" },
      { label: "How It Works", href: "/#how-it-works" },
      { label: "Flashcards", href: "/dashboard#flashcards" },
    ],
  },
];

export default function Footer() {
  return (
    <footer
      className="border-t pt-20 pb-12"
      style={{
        borderColor: "var(--color-border)",
        background: "var(--color-bg-soft)",
      }}
    >
      <div className="container">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
          <div>
            <Link href="/" className="no-underline group inline-block">
              <Logo className="mb-4" />
            </Link>
            <p className="text-sm leading-relaxed max-w-sm text-slate-600">
              Real-Time Visual Intelligence for Learning. Your voice-first multimodal AI tutor.
            </p>
          </div>

          {FOOTER_SECTIONS.map((section) => (
            <div key={section.title}>
              <h4 className="font-semibold text-sm mb-4 text-slate-900">{section.title}</h4>
              <ul className="space-y-2.5 list-none p-0 m-0">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-sm no-underline text-slate-600 hover:text-indigo-600 transition-colors duration-200"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div
          className="border-t mt-16 pt-8 flex flex-col sm:flex-row items-center justify-between gap-4"
          style={{ borderColor: "var(--color-border)" }}
        >
          <p className="text-sm text-slate-500">
            © {new Date().getFullYear()} Synap. All rights reserved.
          </p>
          <p className="text-sm text-slate-500">
            Built for interactive, visual learning.
          </p>
        </div>
      </div>
    </footer>
  );
}
