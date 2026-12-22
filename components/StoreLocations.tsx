import Image from 'next/image';

type Store = {
  name: string;
  address: string;
  city: string;
  whatsappNumber: string;
  whatsappDisplay: string;
  image: {
    src: string;
    alt: string;
  };
  mapQuery: string;
};

const STORES: readonly Store[] = [
  {
    name: "D'Adriana Tienda",
    address: 'Carrera 17 # 5-80',
    city: 'Aguachica, Cesar',
    whatsappNumber: '573154982182',
    whatsappDisplay: '315 498 2182',
    image: {
      src: '/stores/tienda-aguachica.png',
      alt: "Fachada de D'Adriana Tienda en Aguachica, Cesar",
    },
    mapQuery: "D'Adriana Tienda Carrera 17 # 5-80 Aguachica Cesar",
  },
  {
    name: "D'Adriana Tienda",
    address: 'Calle 7 # 28-73, Barrio Las Llanadas',
    city: 'Ocaña, Norte de Santander',
    whatsappNumber: '573123858241',
    whatsappDisplay: '312 385 8241',
    image: {
      src: '/stores/tienda-ocana.png',
      alt: "Fachada de D'Adriana Tienda en Ocaña, Norte de Santander",
    },
    mapQuery: "D'Adriana Tienda Calle 7 # 28-73 Barrio Las Llanadas Ocaña Norte de Santander",
  },
];

function WhatsAppIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="currentColor">
      <path d="M20.52 3.48A11.94 11.94 0 0 0 12.02 0C5.4 0 .02 5.38.02 12c0 2.12.56 4.18 1.62 6L0 24l6.16-1.6A11.95 11.95 0 0 0 12.02 24C18.64 24 24 18.62 24 12c0-3.2-1.24-6.2-3.48-8.52ZM12.02 21.8c-1.86 0-3.68-.5-5.26-1.44l-.38-.22-3.66.96.98-3.56-.24-.38A9.77 9.77 0 0 1 2.22 12c0-5.4 4.4-9.8 9.8-9.8 2.62 0 5.08 1.02 6.94 2.88A9.74 9.74 0 0 1 21.82 12c0 5.4-4.4 9.8-9.8 9.8Zm5.38-7.34c-.3-.14-1.76-.86-2.04-.96-.28-.1-.48-.14-.68.16-.2.3-.78.96-.96 1.16-.18.2-.36.22-.66.08-.3-.14-1.26-.46-2.4-1.48-.88-.78-1.48-1.76-1.66-2.06-.18-.3-.02-.46.14-.6.14-.14.3-.36.44-.54.14-.18.2-.3.3-.5.1-.2.04-.38-.02-.54-.06-.16-.68-1.64-.94-2.24-.24-.58-.5-.5-.68-.5h-.58c-.2 0-.54.08-.82.38-.28.3-1.08 1.06-1.08 2.58 0 1.52 1.1 2.98 1.26 3.18.16.2 2.16 3.3 5.24 4.62.74.32 1.32.5 1.76.64.74.24 1.42.2 1.96.12.6-.1 1.76-.72 2-1.42.24-.7.24-1.3.16-1.42-.08-.12-.28-.2-.58-.34Z" />
    </svg>
  );
}

function LocationIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s7-5.4 7-11.2A7 7 0 1 0 5 10.8C5 16.6 12 22 12 22Z" />
      <circle cx="12" cy="10" r="2.7" />
    </svg>
  );
}

export function StoreLocations() {
  return (
    <ul className="mx-auto grid max-w-4xl gap-8 md:grid-cols-2 md:justify-items-center">
      {STORES.map((store) => {
        const whatsappHref = `https://wa.me/${store.whatsappNumber}`;
        const mapHref = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.mapQuery)}`;

        return (
          <li
            key={`${store.city}-${store.address}`}
            className="group w-full max-w-[340px] justify-self-center overflow-hidden rounded-card border border-surface-alt bg-white shadow-soft transition-[transform,box-shadow,border-color] duration-300 ease-out hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-[0_16px_36px_rgba(18,63,51,0.14)]"
          >
            <div className="relative h-[360px] w-full overflow-hidden bg-surface-alt md:h-[400px]">
              <Image
                src={store.image.src}
                alt={store.image.alt}
                fill
                sizes="(min-width: 768px) 340px, 90vw"
                className="object-cover object-top transition-transform duration-500 ease-out group-hover:scale-[1.02]"
              />
            </div>

            <div className="grid gap-4 p-6 text-center md:p-7">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                  {store.city}
                </p>
                <h3 className="mt-2 font-[family-name:var(--font-serif)] text-2xl text-ink">
                  {store.name}
                </h3>
              </div>

              <div className="grid gap-3 text-sm text-ink/85">
                <p className="flex flex-col items-center gap-2">
                  <span className="text-primary">
                    <LocationIcon />
                  </span>
                  <span>
                    {store.address}
                    <br />
                    {store.city}
                  </span>
                </p>
                <p className="flex flex-col items-center gap-2">
                  <span className="text-primary">
                    <WhatsAppIcon />
                  </span>
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary underline decoration-accent/60 underline-offset-4 transition-colors duration-200 hover:text-primary-hover"
                    aria-label={`Escribir por WhatsApp a la tienda de ${store.city} al ${store.whatsappDisplay}`}
                  >
                    WhatsApp: {store.whatsappDisplay}
                  </a>
                </p>
              </div>

              <div className="pt-2">
                <a
                  href={mapHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-pill border border-primary/20 bg-surface px-5 py-2.5 text-sm font-semibold text-primary transition-[background-color,color,border-color,transform] duration-200 hover:-translate-y-0.5 hover:bg-primary hover:text-white"
                >
                  <LocationIcon />
                  Cómo llegar
                </a>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
