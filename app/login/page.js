"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BRAND } from "@/lib/brand";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    if (res.ok) {
      router.push("/");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "That email and password don't match. Check both and try again.");
    }
  }

  return (
    <div className="login-wrap">
      <div className={"login-art" + (BRAND.image ? " has-photo" : "")} aria-hidden="true"
        style={BRAND.image ? { backgroundImage: `url(${BRAND.image})` } : undefined}>
        <div>
          <div className="wm-name">{BRAND.name}</div>
          <div className="wm-sub">{BRAND.sub}</div>
        </div>
        <p className="wm-line">{BRAND.line}</p>
      </div>
      <main className="login-side">
        <div className="login-card">
          <div className="login-logo">
            <h1 className="name">Welcome back</h1>
            <p className="sub">Sign in to the {BRAND.name} {BRAND.product.toLowerCase()}.</p>
          </div>
          <form className="stack" onSubmit={submit}>
            <label className="field">
              <span>Email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
            {error && <div className="error-text" role="alert">{error}</div>}
            <button className="btn btn-block" type="submit" disabled={loading} style={{ marginTop: 4, padding: "12px 18px" }}>
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
