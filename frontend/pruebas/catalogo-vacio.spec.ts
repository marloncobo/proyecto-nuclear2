import { ingresar, simularApi } from './soporte/identidad';
import { expect, test } from './soporte/sin-tutorial-automatico';

test('CP-AC-004 · el docente ve el catálogo vacío y puede iniciar un alta', async ({ page }) => {
  await simularApi(page, 'DOCENTE');
  await page.route('**/api/academico/espacios', (ruta) => ruta.fulfill({ json: [] }));
  await ingresar(page, 'docente@example.test');
  await page.getByRole('button', { name: 'Ver espacios académicos' }).click();
  await expect(page.getByText('Aún no hay espacios académicos.')).toBeVisible();
  await expect(page.getByRole('button', { name: /nuevo espacio/i })).toBeVisible();
});
