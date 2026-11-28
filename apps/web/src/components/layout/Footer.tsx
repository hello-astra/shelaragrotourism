import { Facebook, Instagram, Mail, MapPin, MessageCircle, Phone, Twitter, Youtube } from 'lucide-react';
import { Link } from 'react-router';
import { to12h } from '@/lib/format';
import { useSite } from '@/lib/queries';

export function Footer() {
  const { data } = useSite();
  if (!data) return null;
  const { content, booking } = data;
  const c = content.contact;
  const address = [c.addressLine, c.city, c.state, c.postalCode].filter(Boolean).join(', ');
  const social = [
    { href: content.social.instagram, label: 'Instagram', Icon: Instagram },
    { href: content.social.facebook, label: 'Facebook', Icon: Facebook },
    { href: content.social.x, label: 'X', Icon: Twitter },
    { href: content.social.youtube, label: 'YouTube', Icon: Youtube },
  ].filter((s) => s.href);
  const whatsapp = c.whatsapp?.replace(/\D/g, '');

  return (
    <footer className="bg-forest text-ivory/80 no-print">
      <div className="container-page grid gap-12 py-16 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <p className="font-display text-3xl text-ivory">{content.brand.hotelName}</p>
          {content.brand.tagline && <p className="eyebrow mt-2 text-brass-light">{content.brand.tagline}</p>}
          {content.footer.about && <p className="mt-5 max-w-sm text-sm leading-relaxed">{content.footer.about}</p>}
          {social.length > 0 && (
            <ul className="mt-6 flex gap-3">
              {social.map(({ href, label, Icon }) => (
                <li key={label}>
                  <a href={href} target="_blank" rel="noopener noreferrer" className="grid h-10 w-10 place-items-center rounded-full border border-ivory/25 transition-colors hover:border-brass-light hover:text-brass-light" aria-label={label}>
                    <Icon className="h-4 w-4" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="eyebrow mb-5 text-brass-light">Visit</p>
          <ul className="space-y-3 text-sm">
            {address && (
              <li className="flex gap-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{address}</span>
              </li>
            )}
            {c.phone && (
              <li className="flex gap-3">
                <Phone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <a href={`tel:${c.phone.replace(/\s/g, '')}`} className="hover:text-ivory">
                  {c.phone}
                </a>
              </li>
            )}
            {c.email && (
              <li className="flex gap-3">
                <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <a href={`mailto:${c.email}`} className="hover:text-ivory">
                  {c.email}
                </a>
              </li>
            )}
            {whatsapp && (
              <li className="flex gap-3">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="hover:text-ivory">
                  WhatsApp us
                </a>
              </li>
            )}
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-5 text-brass-light">Explore</p>
          <ul className="space-y-3 text-sm">
            {[
              ['/rooms', 'Rooms & suites'],
              ['/offers', 'Offers'],
              ['/blog', 'Journal'],
              ['/faq', 'Questions'],
              ['/contact', 'Contact'],
              ['/feedback', 'Share feedback'],
            ].map(([to, label]) => (
              <li key={to}>
                <Link to={to} className="hover:text-ivory">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-5 text-brass-light">Your stay</p>
          <ul className="space-y-3 text-sm">
            <li>Check-in from {content.policies.checkInTime || to12h(booking.checkInTime)}</li>
            <li>Check-out until {content.policies.checkOutTime || to12h(booking.checkOutTime)}</li>
            <li>
              <Link to="/find-booking" className="hover:text-ivory">
                Manage a booking
              </Link>
            </li>
            <li>
              <Link to="/account/bookings" className="hover:text-ivory">
                My account
              </Link>
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t border-ivory/10">
        <div className="container-page flex flex-col gap-2 py-6 text-xs text-ivory/55 sm:flex-row sm:justify-between">
          <p>
            © {new Date().getFullYear()} {content.brand.hotelName}. All rights reserved.
          </p>
          <p>Best rates guaranteed when you book directly with us.</p>
        </div>
      </div>
    </footer>
  );
}
