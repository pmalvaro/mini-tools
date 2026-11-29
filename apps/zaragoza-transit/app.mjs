import { createTransitRepository } from './data/repository.mjs';

export const repository = createTransitRepository();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.error('No se pudo activar el acceso sin conexión.', error);
  });
}
