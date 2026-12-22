import { StoreLocations } from '@/components/StoreLocations';

export default function TiendasPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-[var(--content-max)] px-5 py-16 md:px-6 md:py-20 lg:px-8"
    >
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">
          Nuestras tiendas
        </p>
        <h1 className="mt-3 text-4xl text-ink md:text-5xl">
          Visítanos en nuestras tiendas
        </h1>
        <div aria-hidden="true" className="mx-auto mt-4 h-px w-14 bg-accent" />
        <p className="mt-6 text-lg text-ink/85">
          Te esperamos para asesorarte y ayudarte a encontrar lo mejor para tu piel y tu cabello.
        </p>
      </div>

      <div className="mt-12">
        <StoreLocations />
      </div>
    </main>
  );
}
