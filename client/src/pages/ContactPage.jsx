import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronRight, Clock3, Coffee, Headphones, Mail, MapPin, MessageCircle, Phone, Send, Sparkles, Leaf, UserRound } from 'lucide-react';
import { submitContactEnquiry } from '../services/contact.js';
import OriginalHomepage from './OriginalHomepage.jsx';
import '../styles/contact.css';

const inquiryTypes = ['General Enquiry', 'Order Enquiry', 'Reservation', 'Feedback', 'Business Enquiry', 'Other'];
const contactRows = [
  { icon: MapPin, title: 'Visit Our Café', text: <>Motera, Ahmedabad,<br />Gujarat – 380005</>, action: 'View on Map', href: 'https://maps.google.com/?q=Motera%2C+Ahmedabad%2C+Gujarat+380005', external: true },
  { icon: Phone, title: 'Call Us', text: '+91 98765 43210', action: 'Call Now', href: 'tel:+919876543210' },
  { icon: Mail, title: 'Email Us', text: 'hello@glamourcafe.in', action: 'Send Email', href: 'mailto:hello@glamourcafe.in' },
  { icon: Clock3, title: 'Café Hours', text: 'Mon – Sun : 8:00 AM – 11:00 PM' },
];

export default function ContactPage() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', inquiryType: '', message: '' });
  const [state, setState] = useState({ status: 'idle', message: '' });
  const [submissionId, setSubmissionId] = useState('');
  const revealRef = useRef(null);

  useEffect(() => {
    const root = revealRef.current;
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    const revealTargets = root.querySelectorAll('[data-contact-reveal]');
    revealTargets.forEach((element) => element.classList.add('contact-pending'));
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.remove('contact-pending');
        entry.target.classList.add('contact-visible');
        observer.unobserve(entry.target);
      }
    }), { threshold: 0.12 });
    revealTargets.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  const handleHeroPointerMove = (event) => {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2;
    const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2;
    const image = event.currentTarget.querySelector('img');
    image.style.setProperty('--contact-tilt-x', `${(x * 1.15).toFixed(2)}deg`);
    image.style.setProperty('--contact-tilt-y', `${(-y * 0.9).toFixed(2)}deg`);
    event.currentTarget.style.setProperty('--contact-light-x', `${((x + 1) * 50).toFixed(1)}%`);
    event.currentTarget.style.setProperty('--contact-light-y', `${((y + 1) * 50).toFixed(1)}%`);
  };
  const resetHeroPointer = (event) => {
    const image = event.currentTarget.querySelector('img');
    image.style.setProperty('--contact-tilt-x', '0deg');
    image.style.setProperty('--contact-tilt-y', '0deg');
  };

  const update = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (state.status === 'submitting') return;
    const id = submissionId || (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    setSubmissionId(id);
    setState({ status: 'submitting', message: '' });
    try {
      await submitContactEnquiry({ ...form, submissionId: id });
      setState({ status: 'success', message: 'Thank you. Your message has been sent to Glamour Café.' });
      setForm({ name: '', email: '', phone: '', inquiryType: '', message: '' });
      setSubmissionId('');
    } catch (error) {
      setState({ status: 'error', message: error.message });
    }
  };

  return <div className="contact-page" ref={revealRef}>
    <OriginalHomepage navigationOnly />

    <main>
      <section className="contact-hero" aria-labelledby="contact-title">
        <div className="contact-hero-copy" data-contact-reveal>
          <span className="contact-eyebrow">Get in touch</span>
          <h1 id="contact-title">Contact Glamour <em>Café</em></h1>
          <p>We’re always happy to hear from you. For orders, reservations, feedback or any queries, feel free to reach out.</p>
          <div className="contact-highlights">
            <div><span><Headphones /></span><b>Quick Support</b></div><div><span><CalendarDays /></span><b>Reservations</b></div><div><span><Leaf /></span><b>Feedback &amp; Suggestions</b></div>
          </div>
        </div>
        <div className="contact-hero-photo" data-contact-reveal role="img" aria-label="Latte and pastry at Glamour Café" onPointerMove={handleHeroPointerMove} onPointerLeave={resetHeroPointer}><img src="/assets/images/gallery-latte-art.png" alt="A freshly made café latte" fetchPriority="high" /></div>
      </section>

      <section className="contact-panels" aria-label="Contact details and enquiry form">
        <article className="contact-info contact-card" data-contact-reveal>
          {contactRows.map(({ icon: Icon, title, text, action, href, external }) => <div className="contact-info-row" key={title}>
            <span className="contact-info-icon"><Icon /></span><div className="contact-info-copy"><h2>{title}</h2><p>{text}</p></div>
            {action && <a className="contact-action" href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}><Icon size={16} />{action}<ChevronRight size={16} /></a>}
          </div>)}
        </article>

        <article className="contact-form-card contact-card" data-contact-reveal>
          <Sparkles className="contact-leaf" aria-hidden="true" />
          <h2>Send Us a <em>Message</em></h2><span className="contact-title-rule" />
          <form onSubmit={handleSubmit}>
            <div className="contact-fields">
              <label><span className="sr-only">Your name *</span><UserRound aria-hidden="true" /><input name="name" autoComplete="name" placeholder="Your Name *" required minLength="2" maxLength="80" value={form.name} onChange={update} /></label>
              <label><span className="sr-only">Your email *</span><Mail aria-hidden="true" /><input name="email" type="email" autoComplete="email" placeholder="Your Email *" required maxLength="254" value={form.email} onChange={update} /></label>
              <label><span className="sr-only">Your phone</span><Phone aria-hidden="true" /><input name="phone" type="tel" autoComplete="tel" placeholder="Your Phone" pattern="[0-9+() -]{8,20}" title="Enter 8 to 20 digits, spaces, +, parentheses or hyphens." value={form.phone} onChange={update} /></label>
              <label><span className="sr-only">Inquiry type *</span><MessageCircle aria-hidden="true" /><select name="inquiryType" required value={form.inquiryType} onChange={update}><option value="" disabled>Inquiry Type *</option>{inquiryTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
              <label className="contact-message-field"><span className="sr-only">Your message *</span><MessageCircle aria-hidden="true" /><textarea name="message" placeholder="Your Message *" required minLength="5" maxLength="2000" rows="4" value={form.message} onChange={update} /></label>
            </div>
            {state.message && <p className={`contact-feedback ${state.status}`} role={state.status === 'error' ? 'alert' : 'status'}>{state.status === 'success' && <Check size={17} />}{state.message}</p>}
            <button className="contact-submit" type="submit" disabled={state.status === 'submitting'}>{state.status === 'submitting' ? <><span className="contact-spinner" />Sending…</> : <><Send size={20} />Send Message</>}</button>
          </form>
        </article>
      </section>
    </main>
    <footer className="contact-footer"><Coffee size={17} /> Made with care at Glamour Café</footer>
  </div>;
}
