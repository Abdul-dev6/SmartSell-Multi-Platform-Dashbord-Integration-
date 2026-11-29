import Link from "next/link";

export const metadata = {
  title: "Account deleted · SmartSell",
  robots: { index: false, follow: false },
};

// Shown after a seller deletes their own account (they are already signed out).
export default function AccountDeletedPage() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold text-slate-900">Your account has been deleted</h1>
      <p className="text-slate-600">
        We permanently deleted your SmartSell account, your synced marketplace data and the stored marketplace tokens.
        You have been signed out.
      </p>
      <p className="text-sm text-slate-500">
        We also asked Shopify to remove SmartSell from any store you had connected (you can check under Apps in your
        Shopify admin). To remove SmartSell from eBay or Amazon as well, open your eBay account settings (third-party
        app access) or Amazon Seller Central (Manage Your Apps).
      </p>
      <Link href="/" className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800">
        Back to the home page
      </Link>
    </main>
  );
}
