import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { getAvailableSlots } from "@/lib/availability";
import { getTodayMerida, addDays } from "@/lib/admin-utils";
import { formatFechaLong } from "@/lib/schedule-utils";
import { horaMeridaEnZona, zonaClienteDeBody } from "@/lib/timezone";
import {
  FECHA_RE,
  UUID_RE,
  badRequest,
  isAgentAuthorized,
  readJson,
  unauthorized,
} from "@/lib/agent-auth";

const MAX_DIAS = 14;

// Huecos libres de un servicio desde una fecha, para el agente de WhatsApp.
// Body: { serviceId, desde?: "YYYY-MM-DD" (por defecto hoy en Mérida), dias?: 1–14 (por defecto 7),
//         zona_cliente?: zona IANA del paciente si está en otra zona (p. ej. "America/Cancun") }
// Usa getAvailableSlots(), la misma lógica que el calendario de /agendar.
// Devuelve la fecha ya escrita en español (fecha_texto) para que el modelo
// no tenga que calcular días de la semana.
// Las horas (horas) y las fechas son SIEMPRE de Mérida. Con zona_cliente se
// añade además horas_cliente: cada hora de Mérida con su equivalente en la
// zona del paciente, calculada aquí para que el modelo no tenga que hacer
// aritmética de husos horarios (incidencia 2026-12-08: paciente de Cancún).
export async function POST(req: Request) {
  if (!isAgentAuthorized(req)) return unauthorized();

  const body = await readJson(req);
  if (!body) return badRequest("json_invalido");

  const serviceId = String(body.serviceId ?? "");
  if (!UUID_RE.test(serviceId)) return badRequest("serviceId_invalido");

  const hoy = getTodayMerida();
  let desde = body.desde ? String(body.desde) : hoy;
  if (!FECHA_RE.test(desde)) return badRequest("desde_invalido");
  if (desde < hoy) desde = hoy;

  const diasRaw = Number(body.dias ?? 7);
  const dias = Number.isInteger(diasRaw) ? Math.min(Math.max(diasRaw, 1), MAX_DIAS) : 7;

  const { zona, reconocida } = zonaClienteDeBody(body.zona_cliente);

  const admin = createAdminClient();
  const resultado: {
    fecha: string;
    fecha_texto: string;
    horas: string[];
    horas_cliente?: {
      hora_merida: string;
      hora_cliente: string;
      hora_cliente_texto: string;
      fecha_cliente_texto?: string;
    }[];
  }[] = [];

  for (let i = 0; i < dias; i++) {
    const fecha = addDays(desde, i);
    const r = await getAvailableSlots(admin, serviceId, fecha);
    if (!r.ok) {
      return NextResponse.json({ ok: false, error: "servicio_no_encontrado" }, { status: 404 });
    }
    if (r.slots.length > 0) {
      const dia: (typeof resultado)[number] = {
        fecha,
        fecha_texto: formatFechaLong(fecha),
        horas: r.slots,
      };
      if (zona) {
        dia.horas_cliente = r.slots.map((hora) => {
          const c = horaMeridaEnZona(fecha, hora, zona);
          return {
            hora_merida: hora,
            hora_cliente: c.hora,
            hora_cliente_texto: c.hora_texto,
            // Solo si el día local del paciente no es el de Mérida.
            ...(c.fecha_distinta ? { fecha_cliente_texto: formatFechaLong(c.fecha) } : {}),
          };
        });
      }
      resultado.push(dia);
    }
  }

  return NextResponse.json({
    ok: true,
    zona_horaria: "America/Merida",
    desde,
    hasta: addDays(desde, dias - 1),
    ...(zona
      ? {
          zona_cliente: zona,
          // Zona del paciente menos Mérida el día `desde` al mediodía (puede
          // variar en otras fechas por horario de verano; cada hora de
          // horas_cliente ya viene calculada para su fecha).
          diferencia_horas: horaMeridaEnZona(desde, "12:00", zona).diferencia_minutos / 60,
          nota_zona:
            "horas son de Mérida y son las que se usan para reservar; horas_cliente trae cada " +
            "hora de Mérida con su equivalente en la zona de la persona. Muestra hora_cliente_texto " +
            "tal cual, sin calcular nada.",
        }
      : {}),
    ...(!reconocida
      ? {
          aviso_zona:
            "zona_cliente no es una zona IANA válida y se ignoró: todas las horas son de Mérida.",
        }
      : {}),
    dias_con_horarios: resultado,
  });
}
