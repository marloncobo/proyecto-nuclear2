import { randomUUID } from 'node:crypto';
import { expect, test } from '../pruebas/soporte/sin-tutorial-automatico';
import {
  Api,
  entorno,
  iniciar,
  operar,
  prepararCaso,
  prepararSesion,
  responder,
  type Cuenta,
  type Intento,
  type Sesion,
} from './soporte';

type Caso = Awaited<ReturnType<typeof prepararCaso>>;
type Evaluacion = {
  idIntento: string;
  fecha: string;
  resultado: {
    calificacion: number;
    detalles: Array<{ idPregunta: string; correcta: boolean; puntos: number; contestada: boolean }>;
  };
};
type Aviso = { id: string; idIntento: string; tipo: string; leida: boolean; fechaCreacion: string };

async function preparar(api: Api, cantidad: number, opciones?: Parameters<typeof prepararCaso>[2]) {
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const alumnos = await Promise.all(
    Array.from({ length: cantidad }, () => api.estudiante(docente.token)),
  );
  const caso = await prepararCaso(api, docente, opciones);
  const sesion = await prepararSesion(api, docente, caso.id, alumnos);
  return { admin, docente, alumnos, caso, sesion };
}

async function contestar(
  api: Api,
  estudiante: Cuenta,
  sesion: Sesion,
  caso: Caso,
  elecciones: Array<number | null>,
) {
  const intento = await iniciar(api, estudiante, sesion);
  for (const [indice, eleccion] of elecciones.entries()) {
    const p = caso.preguntas[indice];
    if (indice) await operar(api, estudiante, intento, 'avanzar');
    if (eleccion !== null) await responder(api, estudiante, intento, p.id, p.opciones[eleccion].id);
  }
  return intento;
}

async function entregar(api: Api, estudiante: Cuenta, intento: Intento, nota: number) {
  await operar(api, estudiante, intento, 'finalizar');
  const ruta = '/evaluaciones/' + intento.id;
  const evaluacion = await api.enviar<Evaluacion>('GET', ruta, 200, estudiante.token);
  expect(evaluacion).toMatchObject({ idIntento: intento.id, resultado: { calificacion: nota } });
  expect(await api.enviar('GET', ruta, 200, estudiante.token)).toEqual(evaluacion);
  return evaluacion;
}

test('CP-EV-001/003 · cuatro combinaciones y omisiones con pesos 60/40', async ({ request }) => {
  const api = new Api(request);
  const { alumnos, caso, sesion } = await preparar(api, 5);
  const elecciones = [
    [0, 0],
    [1, 1],
    [0, 1],
    [1, 0],
    [0, null],
  ];
  for (const [indice, e] of alumnos.entries()) {
    const intento = await contestar(api, e, sesion, caso, elecciones[indice]);
    const resultado = await entregar(api, e, intento, [5, 0, 3, 2, 3][indice]);
    expect(resultado.resultado.detalles).toHaveLength(2);
    if (indice === 4) {
      expect(resultado.resultado.detalles).toContainEqual(
        expect.objectContaining({
          idPregunta: caso.preguntas[1].id,
          contestada: false,
          puntos: 0,
        }),
      );
    }
  }
});

test('CP-EV-006/008 · máximo compartido y conservación de los aportes fraccionarios', async ({
  request,
}) => {
  const api = new Api(request);
  const {
    alumnos: [uno, dos],
    caso,
    sesion,
    docente,
  } = await preparar(api, 2, { escala: 5.03, pesos: [0.5, 0.5] });
  const completa = await entregar(api, uno, await contestar(api, uno, sesion, caso, [0, 0]), 5.03);
  expect(completa.resultado.detalles.map((x) => x.puntos)).toEqual([2.52, 2.52]);
  const parcial = await entregar(api, dos, await contestar(api, dos, sesion, caso, [0, 1]), 2.52);
  expect(parcial.resultado.detalles.map((x) => x.puntos).sort()).toEqual([0, 2.52]);
  const compartido = await prepararCaso(api, docente, { pesos: [1] });
  const otraSesion = await prepararSesion(api, docente, compartido.id, [uno]);
  const evaluacion = await entregar(
    api,
    uno,
    await contestar(api, uno, otraSesion, compartido, [0, 0]),
    5,
  );
  expect(evaluacion.resultado.detalles.map((x) => x.puntos)).toEqual([2.5, 2.5]);
});

test('CP-EV-005/007 CP-NO-004/005/008 CP-RE-005/006 · resultados y avisos privados, valoración y relectura', async ({
  request,
}) => {
  const api = new Api(request);
  const {
    admin,
    alumnos: [e, otro],
    caso,
    sesion,
    docente,
  } = await preparar(api, 2);
  const ajeno = await api.docente(admin);
  const intento = await contestar(api, e, sesion, caso, [0, 1]);
  const evaluaciones = '/evaluaciones/' + intento.id;
  const datos = await api.enviar<{ preguntas: Array<{ opciones: unknown[] }> }>(
    'GET',
    '/estudiante/actividades/' + sesion.id,
    200,
    e.token,
  );
  expect(
    datos.preguntas
      .flatMap((x) => x.opciones)
      .every((x) => {
        return (
          Object.keys(x as object)
            .sort()
            .join(',') === 'id,texto'
        );
      }),
  ).toBe(true);
  expect(await api.enviar('GET', '/estudiante/resultados', 200, e.token)).toEqual([]);
  const resultado = await entregar(api, e, intento, 3);
  const rutaAvisos = '/notificaciones';
  const listar = (cuenta: Cuenta, sufijo = '') =>
    api.enviar<Aviso[]>('GET', rutaAvisos + sufijo, 200, cuenta.token);
  const avisosResultado = async () =>
    (await listar(e)).filter((a) => a.idIntento === intento.id && a.tipo === 'RESULTADO');
  await expect
    .poll(async () => (await avisosResultado()).length, {
      message: 'El despachador de pruebas debe entregar el aviso interno de resultado',
      timeout: 35_000,
    })
    .toBe(1);
  expect(await api.enviar('POST', evaluaciones, 201, e.token)).toEqual(resultado);
  expect(await api.enviar('POST', evaluaciones, 201, e.token)).toEqual(resultado);
  const concurrente = await Promise.all(
    [1, 2].map(() => api.enviar('POST', evaluaciones, 201, e.token)),
  );
  expect(concurrente).toEqual([resultado, resultado]);
  expect(await avisosResultado()).toHaveLength(1);
  expect(await api.enviar('GET', '/estudiante/resultados', 200, otro.token)).toEqual([]);
  await api.enviar('GET', evaluaciones, 403, otro.token);

  const valoracion = '/reportes/participaciones/' + intento.id + '/valoraciones';
  const mensaje = 'Identificaste las perspectivas del equipo.';
  await api.enviar('POST', valoracion, 201, docente.token, { mensaje });
  await api.enviar('POST', valoracion, 403, ajeno.token, { mensaje: 'Ajena' });
  await api.enviar(
    'POST',
    '/reportes/participaciones/' + randomUUID() + '/valoraciones',
    404,
    docente.token,
    { mensaje },
  );
  const lectura = await api.enviar<unknown[]>('GET', '/estudiante/resultados', 200, e.token);
  expect(lectura).toEqual([
    expect.objectContaining({
      idIntento: intento.id,
      calificacion: 3,
      respuestas: expect.arrayContaining([
        expect.objectContaining({ correcta: true }),
        expect.objectContaining({ correcta: false }),
      ]),
      valoraciones: [expect.objectContaining({ mensaje })],
    }),
  ]);

  await api.enviar('POST', '/sesiones/' + sesion.id + '/finalizar', 200, docente.token);
  await expect
    .poll(
      async () =>
        (await listar(e)).some((a) => a.idIntento === intento.id && a.tipo === 'VALORACION'),
      {
        message: 'El despachador de pruebas debe entregar el aviso interno de valoración',
        timeout: 35_000,
      },
    )
    .toBe(true);
  const listado = await listar(e);
  expect(
    listado
      .filter((a) => a.idIntento === intento.id)
      .map((a) => a.tipo)
      .sort(),
  ).toEqual(['RESULTADO', 'VALORACION']);
  expect(listado.map((a) => a.fechaCreacion)).toEqual(
    listado
      .map((a) => a.fechaCreacion)
      .sort()
      .reverse(),
  );
  expect(await listar(e, '?limite=1')).toEqual(listado.slice(0, 1));
  expect(await listar(e, '?limite=1&desplazamiento=1')).toEqual(listado.slice(1, 2));
  await api.enviar('GET', rutaAvisos + '?limite=0', 400, e.token);
  await api.enviar('GET', rutaAvisos + '?desplazamiento=-1', 400, e.token);
  const aviso = listado.find((a) => a.tipo === 'VALORACION')!;
  const leer = rutaAvisos + '/' + aviso.id + '/leida';
  await api.enviar('PUT', leer, 401);
  const ajenosAntes = await listar(otro);
  const denegada = await request.put(entorno().api + leer, {
    headers: { Authorization: 'Bearer ' + otro.token },
  });
  expect([403, 404]).toContain(denegada.status());
  expect(await listar(otro)).toEqual(ajenosAntes);
  await api.enviar('PUT', leer, 204, e.token);
  await api.enviar('PUT', leer, 204, e.token);
  expect((await listar(e)).find((a) => a.id === aviso.id)).toMatchObject({ leida: true });
  expect(await api.enviar('GET', evaluaciones, 200, e.token)).toEqual(resultado);
});

test('CP-EV-004 CP-RE-001/002/004/007 · reporte con nota cero, activo, ausencia y permisos', async ({
  request,
}) => {
  const api = new Api(request);
  const {
    admin,
    alumnos: [cero, activo, ausente],
    caso,
    sesion,
    docente,
  } = await preparar(api, 3);
  const ajeno = await api.docente(admin);
  const terminado = await contestar(api, cero, sesion, caso, [1, 1]);
  await entregar(api, cero, terminado, 0);
  const pendiente = await contestar(api, activo, sesion, caso, [0, null]);
  const ruta = '/reportes/sesiones/' + sesion.id;
  await api.enviar('GET', ruta, 403, ajeno.token);
  await api.enviar('GET', '/reportes/sesiones/' + randomUUID(), 404, docente.token);
  const casoRuta = '/reportes/casos/' + caso.id + '/estudiantes/';
  await api.enviar('GET', casoRuta + cero.id, 403, ajeno.token);
  expect(await api.enviar('GET', casoRuta + activo.id, 200, docente.token)).toEqual([]);
  const paraCero = await api.enviar<unknown[]>('GET', casoRuta + cero.id, 200, docente.token);
  expect(paraCero).toHaveLength(1);
  expect(paraCero[0]).toMatchObject({ resultado: { calificacion: 0 } });
  await api.enviar('POST', '/sesiones/' + sesion.id + '/finalizar', 200, docente.token);
  const reporte = await api.enviar<unknown[]>('GET', ruta, 200, docente.token);
  expect(reporte).toHaveLength(3);
  expect(reporte).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ idEstudiante: cero.id, idIntento: terminado.id, calificacion: 0 }),
      expect.objectContaining({
        idEstudiante: activo.id,
        idIntento: pendiente.id,
        calificacion: 3,
      }),
      expect.objectContaining({
        idEstudiante: ausente.id,
        idIntento: null,
        estado: 'AUSENTE',
        calificacion: 0,
      }),
    ]),
  );
  expect(await api.enviar('GET', ruta, 200, docente.token)).toEqual(reporte);
});

test('CP-RE-003 CP-TR-001 · descargar el Excel real con tres filas y contexto académico', async ({
  request,
  page,
}, info) => {
  const api = new Api(request);
  const {
    alumnos: [completo, parcial, ausente],
    caso,
    sesion,
    docente,
  } = await preparar(api, 3);
  const total = await contestar(api, completo, sesion, caso, [0, 0]);
  const incompleto = await contestar(api, parcial, sesion, caso, [0, null]);
  await entregar(api, completo, total, 5);
  await entregar(api, parcial, incompleto, 3);
  await api.enviar('POST', '/sesiones/' + sesion.id + '/finalizar', 200, docente.token);
  await page.goto('/ingreso');
  await page.getByLabel('Correo institucional').fill(docente.correo);
  await page.getByLabel('Contraseña', { exact: true }).fill(docente.clave);
  await page.getByRole('button', { name: 'Entrar a mi espacio' }).click();
  await page.getByRole('button', { name: 'Resultados', exact: true }).click();
  await page.getByLabel('Sesión para exportar').selectOption(sesion.id);
  await page.getByRole('button', { name: 'Preparar reporte' }).click();
  await expect(page.getByText('2 de 2 preguntas respondidas')).toBeVisible();
  await expect(page.getByText('1 de 2 preguntas respondidas')).toBeVisible();
  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toMatch(/\.xlsx$/);
  const ruta = info.outputPath('participacion.xlsx');
  await archivo.saveAs(ruta);
  await info.attach('Reporte Excel con datos ficticios', {
    path: ruta,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const { Workbook } = (await import('exceljs')).default;
  const libro = new Workbook();
  await libro.xlsx.readFile(ruta);
  const hoja = libro.getWorksheet('Participación')!;
  expect(hoja.getCell('A1').value).toBe('Reporte de participación');
  expect(hoja.getCell('B2').value).toBe(caso.datos.nombre);
  expect(hoja.getCell('B3').text).toContain('2026-2');
  expect(hoja.autoFilter).toBe('A7:I10');
  const fila = (correo: string) =>
    [8, 9, 10].map((numero) => hoja.getRow(numero)).find((r) => r.getCell(2).text === correo)!;
  for (const [e, intento, nota, respuestas] of [
    [completo, total, 5, 2],
    [parcial, incompleto, 3, 1],
  ] as const) {
    const dato = fila(e.correo);
    expect([
      dato.getCell(4).value,
      dato.getCell(5).value,
      dato.getCell(6).value,
      dato.getCell(9).value,
    ]).toEqual([nota, respuestas, 2, intento.id]);
  }
  const falta = fila(ausente.correo);
  expect([
    falta.getCell(3).value,
    falta.getCell(4).value,
    falta.getCell(7).value,
    falta.getCell(9).value,
  ]).toEqual(['Ausente', 0, 2, null]);
});
