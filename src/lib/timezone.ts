// Conversión de la hora de una cita (siempre hora de Mérida) a la hora local
// del paciente cuando está en otra zona. Sin dependencias: usa Intl, que
// incluye la base de datos IANA y el horario de verano de cada país.
//
// Las citas se guardan en hora de Mérida (appointments.fecha / hora_inicio);
// aquí solo se calcula cómo se ve esa misma hora en la zona del paciente.

export const ZONA_MERIDA = "America/Merida";

// Forma de un identificador IANA razonable (America/Cancun, Europe/Madrid,
// America/Argentina/Buenos_Aires, UTC). Evita pasar texto libre a Intl.
const ZONA_RE = /^[A-Za-z]+(?:[_+\-A-Za-z0-9]*)(?:\/[A-Za-z_+\-0-9]+){0,2}$/;

const validCache = new Map<string, boolean>();

// true si es una zona IANA que este runtime conoce.
export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string") return false;
  const z = zone.trim();
  if (z.length === 0 || z.length > 64 || !ZONA_RE.test(z)) return false;
  const cached = validCache.get(z);
  if (cached !== undefined) return cached;
  let ok = true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
  } catch {
    ok = false;
  }
  validCache.set(z, ok);
  return ok;
}

// Interpreta el campo zona_cliente que manda el agente. Vacío o la propia zona
// de Mérida = sin otra zona. Un valor que no es una zona IANA conocida no
// rompe la petición: se ignora y se indica con reconocida: false para que la
// respuesta lo avise y las horas se sigan dando en hora de Mérida.
export function zonaClienteDeBody(raw: unknown): { zona: string | null; reconocida: boolean } {
  const z = typeof raw === "string" ? raw.trim() : "";
  if (!z) return { zona: null, reconocida: true };
  if (!isValidTimeZone(z)) return { zona: null, reconocida: false };
  if (z === ZONA_MERIDA) return { zona: null, reconocida: true };
  return { zona: z, reconocida: true };
}

type Partes = { y: number; mo: number; d: number; h: number; mi: number };

function partesEn(instant: Date, timeZone: string): Partes {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute") };
}

// Instante UTC en que, en `timeZone`, el reloj marca fecha (YYYY-MM-DD) y hora (HH:MM).
function instanteDe(fecha: string, hora: string, timeZone: string): Date {
  const [y, mo, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  const pared = Date.UTC(y, mo - 1, d, h, mi);
  // Dos pasadas: la primera estima el desfase con la hora de pared como si
  // fuera UTC; la segunda lo corrige si el desfase cambia ese día (horario de verano).
  let instant = pared;
  for (let i = 0; i < 2; i++) {
    const p = partesEn(new Date(instant), timeZone);
    const vista = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    instant += pared - vista;
  }
  return new Date(instant);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function fechaIso(p: Partes): string {
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

// "17:00" → "5 pm", "09:30" → "9:30 am", "00:00" → "12 am".
export function horaTexto12(hora: string): string {
  const [h, m] = hora.split(":").map(Number);
  const sufijo = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${sufijo}` : `${h12}:${pad(m)} ${sufijo}`;
}

export type HoraEnZona = {
  hora: string; // HH:MM en la zona del paciente
  hora_texto: string; // "5 pm"
  fecha: string; // YYYY-MM-DD en la zona del paciente
  fecha_distinta: boolean; // el día local del paciente no es el de Mérida
  diferencia_minutos: number; // zona del paciente menos Mérida (60 = una hora más)
};

// Cómo se ve la hora de Mérida `fecha` + `hora` en `zone`.
export function horaMeridaEnZona(fecha: string, hora: string, zone: string): HoraEnZona {
  const instant = instanteDe(fecha, hora, ZONA_MERIDA);
  const p = partesEn(instant, zone);
  const horaLocal = `${pad(p.h)}:${pad(p.mi)}`;
  const fechaLocal = fechaIso(p);
  const pared = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
  const [y, mo, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  const paredMerida = Date.UTC(y, mo - 1, d, h, mi);
  return {
    hora: horaLocal,
    hora_texto: horaTexto12(horaLocal),
    fecha: fechaLocal,
    fecha_distinta: fechaLocal !== fecha,
    diferencia_minutos: Math.round((pared - paredMerida) / 60000),
  };
}

// Nombre corto y legible de una zona: "Cancun (GMT-5)", "Madrid (GMT+1)".
export function etiquetaZona(zone: string, fecha: string, hora: string): string {
  const ciudad = (zone.split("/").pop() ?? zone).replace(/_/g, " ");
  const instant = instanteDe(fecha, hora, ZONA_MERIDA);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")?.value;
  return off ? `${ciudad} (${off})` : ciudad;
}
