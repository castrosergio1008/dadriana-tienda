import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Política de privacidad | D’Adriana Tienda',
  description:
    'Cómo D’Adriana Tienda trata los datos personales: qué recogemos, para qué, cuánto se conservan y cómo ejercer tus derechos.',
  alternates: { canonical: '/privacidad' },
};

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: '1. Responsable',
    body: [
      'Responsable del tratamiento: **D’Adriana Tienda** (comercio de belleza y cuidado personal).',
      'Contacto para temas de datos: [DATO A VALIDAR — correo o WhatsApp oficial].',
    ],
  },
  {
    heading: '2. Qué datos recogemos',
    body: [
      'En este sitio solo recogemos datos cuando tú los escribes: el **nombre**, el **comentario y la puntuación** de una reseña, y — si decides darlo — un **correo electrónico opcional**.',
      'No recogemos datos de salud, datos de pago, documentos de identidad ni datos de ubicación. Tampoco instalamos herramientas que creen un perfil tuyo.',
    ],
  },
  {
    heading: '3. Para qué los usamos',
    body: [
      'Para **publicar tu reseña** (con tu nombre y puntuación) y, si facilitaste el correo, para **avisarte sobre el estado de tu reseña**. Nunca usamos tus datos para publicidad de terceros.',
    ],
  },
  {
    heading: '4. Base legal y consentimiento',
    body: [
      'Tratamos tus datos por tu **consentimiento**, que das al marcar la casilla de la reseña. Puedes retirarlo escribiéndonos en cualquier momento.',
    ],
  },
  {
    heading: '5. Cuánto se conservan',
    body: [
      'Reseñas **aprobadas**: el nombre se conserva mientras la reseña esté publicada; el correo se **elimina automáticamente a los 12 meses**.',
      'Reseñas **rechazadas o pendientes**: se eliminan a los **30 días**.',
      'Los datos de pedidos se gestionan por WhatsApp y no se guardan en este sitio.',
    ],
  },
  {
    heading: '6. Tus derechos (Ley 1581 de 2012)',
    body: [
      'Puedes **consultar, actualizar o suprimir** tus datos, y oponerte al tratamiento, escribiéndonos a [DATO A VALIDAR — correo o WhatsApp oficial].',
      'También puedes presentar un reclamo ante la **Superintendencia de Industria y Comercio (SIC)**.',
    ],
  },
  {
    heading: '7. Seguridad',
    body: [
      'El sitio usa conexión cifrada (HTTPS) y solo el personal autorizado puede ver el correo que facilitaste. El correo nunca se publica.',
    ],
  },
];

export default function PrivacidadPage() {
  return (
    <main id="main" tabIndex={-1} className="w-full bg-surface py-12 md:py-16">
      <div className="mx-auto w-full px-5 text-ink md:px-8 lg:px-10">
        <h1 className="font-[family-name:var(--font-serif)] text-3xl md:text-4xl">
          Política de privacidad
        </h1>
        <p className="mt-4 text-ink/75">
          Última actualización: 16 de diciembre de 2026.
        </p>
        <div className="grid gap-x-10 lg:grid-cols-2 xl:grid-cols-3">
          {SECTIONS.map((section) => (
            <section key={section.heading} className="mt-8">
              <h2 className="text-xl font-semibold">{section.heading}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="mt-3 leading-relaxed text-ink/80">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
