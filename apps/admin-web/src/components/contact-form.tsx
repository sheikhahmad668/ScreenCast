'use client';
import { useState } from 'react';
import { Button, Input, Label } from './ui';

const SALES = process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'sales@example.com';

/** Opens the visitor's email client with a prefilled message (no data is stored by this form). */
export function ContactForm() {
  const [v, setV] = useState({ name: '', email: '', company: '', screens: '', message: '' });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="surface mt-6 grid gap-4 rounded-2xl p-6 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      const body = `Name: ${v.name}\nEmail: ${v.email}\nCompany: ${v.company}\nScreens: ${v.screens}\n\n${v.message}`;
      window.location.href = `mailto:${SALES}?subject=${encodeURIComponent('ScreenCast Global Pro enquiry')}&body=${encodeURIComponent(body)}`;
    }}>
      <div><Label htmlFor="cn">Name</Label><Input id="cn" required value={v.name} onChange={set('name')} /></div>
      <div><Label htmlFor="ce">Email</Label><Input id="ce" type="email" required value={v.email} onChange={set('email')} /></div>
      <div><Label htmlFor="cc">Company</Label><Input id="cc" value={v.company} onChange={set('company')} /></div>
      <div><Label htmlFor="cs">Number of screens</Label><Input id="cs" inputMode="numeric" value={v.screens} onChange={set('screens')} /></div>
      <div className="sm:col-span-2"><Label htmlFor="cm">Message</Label><textarea id="cm" required rows={4} value={v.message} onChange={set('message')} className="w-full rounded-lg border border-line bg-[var(--surface)] p-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/25" /></div>
      <div className="sm:col-span-2"><Button type="submit">Send message</Button><p className="mt-2 text-xs text-muted">Opens your email app. Nothing is stored by this form.</p></div>
    </form>
  );
}
