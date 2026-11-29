import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';

export type Metodo = 'GET' | 'POST' | 'PUT';
export type Cuenta = { id: string; correo: string; clave: string; token: string };
export type Intento = {
  id: string;
  idSesion: string;
  preguntaActual: string;
  respuestas: Record<string, string>;
  estado: string;
  inicio: string;
  limite: string;
};
export type Sesion = {
  id: string;
  estado: string;
  convocatorias: Array<{ idEstudiante: string; codigoAcceso?: string }>;
};

const clave = 'Psicoapp-E2E-clave-ficticia!';

export function entorno() {
  const direccion = new URL(process.env['PSICOAPP_E2E_API_URL'] ?? 'http://127.0.0.1:8080');
  if (
    direccion.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(direccion.hostname) ||
    direccion.username ||
    direccion.password
  ) {
    throw new Error('La suite requiere una API local con base aislada.');
  }
  const correo = process.env['PSICOAPP_E2E_ADMIN_CORREO'];
  const claveAdmin = process.env['PSICOAPP_E2E_ADMIN_CLAVE'];
  if (!correo?.endsWith('@example.test') || !claveAdmin) {
    throw new Error(
      'Configura PSICOAPP_E2E_ADMIN_CORREO y PSICOAPP_E2E_ADMIN_CLAVE con un administrador de ensayo de example.test.',
    );
  }
  return { api: direccion.origin + '/api', correo, claveAdmin };
}

export class Api {
  private readonly base = entorno().api;

  constructor(private readonly solicitud: APIRequestContext) {}

  async enviar<T = unknown>(
    metodo: Metodo,
    ruta: string,
    estado: number,
    token?: string,
    datos?: unknown,
  ): Promise<T> {
    const respuesta = await this.solicitud.fetch(this.base + ruta, {
      method: metodo,
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      data: datos,
      maxRedirects: 0,
    });
    const cuerpo = (await respuesta.text()).trim();
    const json =
      cuerpo && respuesta.headers()['content-type']?.includes('json')
        ? JSON.parse(cuerpo)
        : undefined;
    const detalle = typeof json?.detail === 'string' ? ': ' + json.detail : '';
    expect(respuesta.status(), metodo + ' ' + ruta.split('?')[0] + detalle).toBe(estado);
    return json as T;
  }

  async ingresar(correo: string, contrasena: string = clave) {
    return this.enviar<{ token: string; requiereCambioClave: boolean }>(
      'POST',
      '/identidad/ingreso',
      200,
      undefined,
      { correo, clave: contrasena },
    );
  }

  async admin() {
    const { correo, claveAdmin } = entorno();
    return (await this.ingresar(correo, claveAdmin)).token;
  }

  async docente(admin: string, permitir = true): Promise<Cuenta> {
    const correo = nuevoCorreo('docente');
    const usuario = await this.enviar<{ id: string }>('POST', '/identidad/docentes', 201, admin, {
      correo,
      clave,
      nombre: 'Docente de prueba',
    });
    if (permitir) {
      await this.enviar(
        'PUT',
        '/identidad/usuarios/' + usuario.id + '/creacion-casos',
        200,
        admin,
        { habilitado: true },
      );
    }
    return { ...usuario, correo, clave, token: (await this.ingresar(correo)).token };
  }

  async estudiante(actor: string, activar = true): Promise<Cuenta> {
    const correo = nuevoCorreo('estudiante');
    const nombre = 'Estudiante ' + correo.split('@')[0];
    const usuario = await this.enviar<{ id: string }>(
      'POST',
      '/identidad/estudiantes',
      201,
      actor,
      { correo, clave, nombre },
    );
    let { token } = await this.ingresar(correo);
    if (!activar) return { ...usuario, correo, clave, token };
    const nueva = clave + 'personal';
    await this.enviar('PUT', '/identidad/clave-inicial', 204, token, { clave: nueva });
    token = (await this.ingresar(correo, nueva)).token;
    return { ...usuario, correo, clave: nueva, token };
  }
}

export function nuevoCorreo(rol: string) {
  return rol + '-' + randomUUID().slice(0, 12) + '@example.test';
}

export function datosCaso(
  opciones: { pesos?: number[]; escala?: number; cantidad?: number; nombre?: string } = {},
) {
  const preguntas = Array.from({ length: opciones.cantidad ?? 2 }, (_, indice) => ({
    id: randomUUID(),
    enunciado: '¿Cómo actuar en la situación ' + (indice + 1) + '?',
    orden: indice + 1,
    opciones: [
      {
        id: randomUUID(),
        texto: 'Escuchar antes de intervenir',
        esCorrecta: true,
        justificacion: 'Considera otras perspectivas.',
      },
      {
        id: randomUUID(),
        texto: 'Interrumpir la conversación',
        esCorrecta: false,
        justificacion: 'Limita el diálogo.',
      },
    ],
  }));
  const pesos = opciones.pesos ?? [0.6, 0.4];
  return {
    nombre: opciones.nombre ?? 'Conflicto en un equipo ' + randomUUID().slice(0, 8),
    desarrolloSituacional: 'Ejercicio académico de escucha activa.',
    contexto: 'Actividad académica ficticia.',
    tiempoEstimadoMin: 30,
    escenarios: [
      {
        id: randomUUID(),
        titulo: 'Trabajo en equipo',
        contextoSituacional: 'Dos personas discrepan.',
        orden: 1,
        preguntas,
      },
    ],
    rubrica: {
      id: randomUUID(),
      nombre: 'Escucha activa',
      escalaMaxima: opciones.escala ?? 5,
      criterios: pesos.map((ponderacion, indice) => ({
        id: randomUUID(),
        nombre: 'Criterio ' + (indice + 1),
        ponderacion,
        preguntas: (pesos.length === 1
          ? preguntas
          : preguntas.filter((_, i) => i % pesos.length === indice)
        ).map((p) => p.id),
      })),
    },
  };
}

export async function prepararCaso(
  api: Api,
  docente: Cuenta,
  opciones?: Parameters<typeof datosCaso>[0],
) {
  const datos = datosCaso(opciones);
  const creado = await api.enviar<{ id: string }>('POST', '/casos', 201, docente.token, datos);
  await api.enviar('POST', '/casos/' + creado.id + '/publicar', 200, docente.token);
  return { ...creado, datos, preguntas: datos.escenarios[0].preguntas };
}

export async function espacio(api: Api, docente: Cuenta, estudiantes: Cuenta[] = []) {
  return api.enviar<{ id: string }>('POST', '/academico/espacios', 201, docente.token, {
    nombre: 'Espacio de QA ' + randomUUID().slice(0, 8),
    periodo: '2026-2',
    estudiantes: estudiantes.map((e) => e.id),
  });
}

export function fecha(desfaseMinutos = 0) {
  return new Date(Math.floor(Date.now() / 1000) * 1000 + desfaseMinutos * 60_000).toISOString();
}

export async function prepararSesion(
  api: Api,
  docente: Cuenta,
  idCaso: string,
  estudiantes: Cuenta[],
  opciones: { modo?: 'FLEXIBLE' | 'RESTRINGIDA'; abrir?: boolean } = {},
) {
  const { id: idEspacio } = await espacio(api, docente, estudiantes);
  const abrir = opciones.abrir ?? true;
  const sesion = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, {
    idCaso,
    idEspacio,
    modoNavegacion: opciones.modo ?? 'FLEXIBLE',
    duracionMaximaMin: 15,
    inicioPrevisto: fecha(abrir ? -1 : 10),
    finPrevisto: fecha(40),
    estudiantes: estudiantes.map((e) => e.id),
  });
  if (abrir) await api.enviar('POST', '/sesiones/' + sesion.id + '/iniciar', 200, docente.token);
  return sesion;
}

export function iniciar(api: Api, estudiante: Cuenta, sesion: Sesion) {
  return api.enviar<Intento>(
    'POST',
    '/estudiante/actividades/' + sesion.id + '/iniciar',
    201,
    estudiante.token,
  );
}

export function consultar(api: Api, estudiante: Cuenta, intento: Intento) {
  return api.enviar<Intento>('GET', '/participaciones/' + intento.id, 200, estudiante.token);
}

export function responder(
  api: Api,
  estudiante: Cuenta,
  intento: Intento,
  idPregunta: string,
  idOpcion: string,
  estado = 200,
) {
  return api.enviar<Intento>(
    'PUT',
    '/participaciones/' + intento.id + '/respuestas',
    estado,
    estudiante.token,
    { idPregunta, idOpcion },
  );
}

export function operar(
  api: Api,
  estudiante: Cuenta,
  intento: Intento,
  accion: string,
  estado = 200,
) {
  return api.enviar<Intento>(
    'POST',
    '/participaciones/' + intento.id + '/' + accion,
    estado,
    estudiante.token,
  );
}
