import { createTransitRepository } from './data/repository.mjs';

export const repository = createTransitRepository();

if ('serviceWorker' in navigator) {
  const { serviceWorker } = navigator;
  if (serviceWorker.controller) {
    serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
  }
  serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch((error) => {
    console.error('No se pudo activar el acceso sin conexión.', error);
  });
}
