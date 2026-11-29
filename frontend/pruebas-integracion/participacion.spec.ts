import { randomUUID } from 'node:crypto';
import { expect, test } from '../pruebas/soporte/sin-tutorial-automatico';
import {
  Api,
  consultar,
  entorno,
  iniciar,
  operar,
  prepararCaso,
  prepararSesion,
  responder,
  type Intento,
} from './soporte';

async function escenario(
  api: Api,
  opciones?: Parameters<typeof prepararCaso>[2],
  modo?: 'FLEXIBLE' | 'RESTRINGIDA',
) {
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const [e, otro] = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente, opciones);
  const sesion = await prepararSesion(api, docente, caso.id, [e], { modo });
  return { admin, docente, e, otro, caso, sesion };
}

test('CP-PA-001/002/004/005/006/007/008/011 · inicio, orden, respuestas y reanudación', async ({
  request,
}) => {
  const api = new Api(request);
  const { docente, e, otro, caso, sesion } = await escenario(api, { cantidad: 3 });
  const actividad = '/estudiante/actividades/' + sesion.id;
  expect(await api.enviar('GET', actividad, 200, e.token)).toMatchObject({ intento: null });
  await api.enviar('GET', actividad, 403, otro.token);
  await api.enviar('POST', actividad + '/iniciar', 403, otro.token);
  const abierto = await iniciar(api, e, sesion);
  const [p1, p2, p3] = caso.preguntas;
  expect(abierto).toMatchObject({
    idSesion: sesion.id,
    preguntaActual: p1.id,
    estado: 'EN_PROGRESO',
    respuestas: {},
  });
  expect(Date.parse(abierto.limite) - Date.parse(abierto.inicio)).toBe(15 * 60_000);
  await responder(api, otro, abierto, p1.id, p1.opciones[0].id, 403);
  await responder(api, e, abierto, p1.id, p2.opciones[0].id, 400);
  await responder(api, e, abierto, p1.id, randomUUID(), 400);
  expect(await consultar(api, e, abierto)).toMatchObject({ respuestas: {} });
  await responder(api, e, abierto, p1.id, p1.opciones[0].id);
  await responder(api, e, abierto, p1.id, p1.opciones[1].id);
  expect(await operar(api, e, abierto, 'avanzar')).toMatchObject({ preguntaActual: p2.id });
  expect(await operar(api, e, abierto, 'avanzar')).toMatchObject({ preguntaActual: p3.id });
  expect(await operar(api, e, abierto, 'retroceder')).toMatchObject({ preguntaActual: p2.id });
  const sesionRestaurada = { ...e, token: (await api.ingresar(e.correo, e.clave)).token };
  const restaurado = await operar(api, sesionRestaurada, abierto, 'reanudar');
  expect(restaurado).toMatchObject({ id: abierto.id, respuestas: { [p1.id]: p1.opciones[1].id } });
  expect(Date.parse(restaurado.inicio)).toBe(Date.parse(abierto.inicio));
  expect(Date.parse(restaurado.limite)).toBe(Date.parse(abierto.limite));
  await operar(api, e, abierto, 'finalizar');
  const restringida = await prepararSesion(api, docente, caso.id, [e], { modo: 'RESTRINGIDA' });
  const intento = await iniciar(api, e, restringida);
  await operar(api, e, intento, 'avanzar', 409);
  await responder(api, e, intento, p1.id, p1.opciones[0].id);
  await operar(api, e, intento, 'avanzar');
  await operar(api, e, intento, 'retroceder', 409);
  expect(await consultar(api, e, intento)).toMatchObject({
    preguntaActual: p2.id,
    respuestas: { [p1.id]: p1.opciones[0].id },
  });
});

test('CP-PA-013/014/015 · autorización, inicio concurrente y evaluación de la última selección', async ({
  request,
}) => {
  const api = new Api(request);
  const { admin, docente, e, caso, sesion } = await escenario(api);
  const ajeno = await api.docente(admin);
  const [p1, p2] = caso.preguntas;
  const primer = await iniciar(api, e, sesion);
  const ruta = '/estudiante/actividades/' + sesion.id + '/iniciar';
  const permiso = '/sesiones/' + sesion.id + '/reintentos/' + e.id;
  await api.enviar('POST', ruta, 409, e.token);
  await responder(api, e, primer, p1.id, p1.opciones[0].id);
  await responder(api, e, primer, p1.id, p1.opciones[1].id);
  await operar(api, e, primer, 'avanzar');
  await responder(api, e, primer, p2.id, p2.opciones[0].id);
  await operar(api, e, primer, 'finalizar');
  await api.enviar('POST', ruta, 409, e.token);
  await api.enviar('PUT', permiso, 403, ajeno.token);
  await api.enviar('PUT', permiso, 204, docente.token);
  const url = entorno().api + ruta;
  const solicitudes = await Promise.all(
    [1, 2].map(() =>
      request.post(url, {
        headers: { Authorization: 'Bearer ' + e.token },
      }),
    ),
  );
  expect(solicitudes.map((r) => r.status()).sort()).toEqual([201, 409]);
  const segundo: Intento = await solicitudes.find((r) => r.status() === 201)!.json();
  expect(segundo.id).not.toBe(primer.id);
  await responder(api, e, segundo, p1.id, p1.opciones[1].id);
  await responder(api, e, segundo, p1.id, p1.opciones[0].id);
  await operar(api, e, segundo, 'avanzar');
  await responder(api, e, segundo, p2.id, p2.opciones[0].id);
  await operar(api, e, segundo, 'finalizar');
  const resultados = await api.enviar<Array<{ idIntento: string; calificacion: number }>>(
    'GET',
    '/estudiante/resultados',
    200,
    e.token,
  );
  expect(resultados.map((r) => [r.idIntento, r.calificacion])).toEqual(
    expect.arrayContaining([
      [primer.id, 2],
      [segundo.id, 5],
    ]),
  );
  const primerPersistido = await consultar(api, e, primer);
  expect(primerPersistido).toMatchObject({
    respuestas: { [p1.id]: p1.opciones[1].id, [p2.id]: p2.opciones[0].id },
  });
  expect(Date.parse(primerPersistido.inicio)).toBe(Date.parse(primer.inicio));
  expect(await consultar(api, e, segundo)).toMatchObject({
    respuestas: { [p1.id]: p1.opciones[0].id, [p2.id]: p2.opciones[0].id },
  });
  await api.enviar('POST', '/sesiones/' + sesion.id + '/finalizar', 200, docente.token);
  await api.enviar('POST', ruta, 403, e.token);
});

test('CP-PA-016/017 · la sesión publica su secuencia y solo el convocado puede consultar', async ({
  request,
}) => {
  const api = new Api(request);
  const { docente, e, otro, caso } = await escenario(api, { cantidad: 3 });
  const pendiente = await prepararSesion(api, docente, caso.id, [e], { abrir: false });
  const enlace = '/estudiante/actividades/' + pendiente.id;
  expect(await api.enviar('GET', enlace, 200, e.token)).toMatchObject({
    intento: null,
    actividad: { accion: 'ESPERAR' },
  });
  expect(await api.enviar('GET', '/estudiante/actividades', 200, otro.token)).toEqual([]);
  await api.enviar('GET', enlace, 403, otro.token);
  await api.enviar('POST', enlace + '/iniciar', 403, e.token);
  const ids = caso.preguntas.map((p) => p.id);
  for (const alterada of [
    ids,
    [...ids].reverse(),
    [ids[0], ids[2]],
    [ids[0], ids[1], randomUUID()],
  ]) {
    const sesion = await prepararSesion(api, docente, caso.id, [e]);
    const intento = await api.enviar<Intento>('POST', '/participaciones', 201, e.token, {
      idSesion: sesion.id,
      preguntas: alterada,
    });
    expect(intento.preguntaActual).toBe(ids[0]);
    expect((await operar(api, e, intento, 'avanzar')).preguntaActual).toBe(ids[1]);
    expect((await operar(api, e, intento, 'avanzar')).preguntaActual).toBe(ids[2]);
    await operar(api, e, intento, 'finalizar');
  }
});

test('CP-PA-009 CP-PA-018 · cancelar y confirmar el mismo intento con backend real', async ({
  request,
  page,
}) => {
  const api = new Api(request);
  const { e, caso, sesion } = await escenario(api);
  await page.goto('/ingreso');
  await page.getByLabel('Correo institucional').fill(e.correo);
  await page.getByLabel('Contraseña', { exact: true }).fill(e.clave);
  await page.getByRole('button', { name: 'Entrar a mi espacio' }).click();
  await page.getByRole('button', { name: 'Iniciar actividad', exact: true }).click();
  const opcion = page.getByRole('radio', { name: 'Escuchar antes de intervenir' });
  await opcion.check();
  await expect(page.getByText('1 de 2 preguntas respondidas')).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await expect(page.getByText('Pregunta 2 de 2')).toBeVisible();
  await opcion.check();
  await expect(page.getByText('2 de 2 preguntas respondidas')).toBeVisible();
  const { intento } = await api.enviar<{ intento: Intento }>(
    'GET',
    '/estudiante/actividades/' + sesion.id,
    200,
    e.token,
  );
  expect(intento.estado).toBe('EN_PROGRESO');
  const solicitudes: number[] = [];
  page.on('response', (r) => {
    if (
      r.request().method() === 'POST' &&
      r.url().endsWith('/participaciones/' + intento.id + '/finalizar')
    )
      solicitudes.push(r.status());
  });
  const entregar = page.getByRole('button', { name: 'Entregar', exact: true });
  const dialogo = page.getByRole('dialog', { name: '¿Entregar la simulación?' });
  await entregar.click();
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole('button', { name: 'Seguir respondiendo' }).click();
  await expect(dialogo).toBeHidden();
  await expect(opcion).toBeChecked();
  expect(await consultar(api, e, intento)).toEqual(intento);
  expect(await api.enviar('GET', '/estudiante/resultados', 200, e.token)).toEqual([]);
  expect(solicitudes).toEqual([]);
  await entregar.click();
  await dialogo.getByRole('button', { name: 'Confirmar entrega' }).click();
  await expect(page.getByRole('heading', { name: caso.datos.nombre, exact: true })).toBeVisible();
  await expect(page.getByText('Tu respuesta: Escuchar antes de intervenir')).toHaveCount(2);
  const menu = page.getByRole('navigation', { name: 'Secciones del estudiante' });
  await menu.getByRole('button', { name: 'Mis actividades', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continuar actividad' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ver resultado' })).toBeVisible();
  await menu.getByRole('button', { name: 'Mis resultados', exact: true }).click();
  await page.getByRole('button', { name: 'Todos los intentos' }).click();
  await expect(page.getByRole('button', { name: 'Ver retroalimentación' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Ver retroalimentación' }).click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  const p = caso.preguntas[0];
  await responder(api, e, intento, p.id, p.opciones[1].id, 409);
  await operar(api, e, intento, 'finalizar', 409);
  expect(await consultar(api, e, intento)).toMatchObject({
    estado: 'FINALIZADO',
    respuestas: intento.respuestas,
  });
  expect(solicitudes).toEqual([200]);
});
