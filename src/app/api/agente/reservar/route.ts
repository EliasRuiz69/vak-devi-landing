import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { getAvailableSlots } from "@/lib/availability";
import { saveAppointment } from "@/lib/booking";
import { getTodayMerida } from "@/lib/admin-utils";
import { formatFechaLong } from "@/lib/schedule-utils";
import { horaMeridaEnZona, zonaClienteDeBody } from "@/lib/timezone";
import {
  FECHA_RE,
  HORA_RE,
  UUID_RE,
  badRequest,
  isAgentAuthorized,
  readJson,
  unauthorized,
} from "@/lib/agent-auth";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Reserva una cita desde el agente de WhatsApp.
// Body: { serviceId, fecha, hora, nombre, email, telefono, zona_cliente? }
// - fecha y hora son SIEMPRE de Mérida (las de consultar_disponibilidad).
// - zona_cliente (IANA, p. ej. "America/Cancun") solo si la persona está en
//   otra zona: si su hora local difiere de la de Mérida se guarda en
//   appointments.zona_cliente y la respuesta incluye su hora local. Una zona
//   inválida se ignora (la cita se guarda igual, en hora de Mérida).
// - telefono lo pone n8n a partir del chat de WhatsApp, nunca el modelo.
// - No se guarda motivo de consulta (minimización de datos de salud).
// - Idempotente: si la misma persona (correo o teléfono) ya tiene una cita
//   activa de ese servicio en esa fecha y hora, responde ok con
//   ya_existia: true y no guarda ni envía emails de nuevo.
// - Vuelve a comprobar el hueco con getAvailableSlots() justo antes de
//   guardar; si ya no está libre responde 409 con alternativas del mismo día.
export async function POST(req: Request) {
  if (!isAgentAuthorized(req)) return unauthorized();

  const body = await readJson(req);
  if (!body) return badRequest("json_invalido");

  const serviceId = String(body.serviceId ?? "");
  const fecha = String(body.fecha ?? "");
  const hora = String(body.hora ?? "");
  const nombre = String(body.nombre ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  const telefono = String(body.telefono ?? "").replace(/\D/g, "");

  if (!UUID_RE.test(serviceId)) return badRequest("serviceId_invalido");
  if (!FECHA_RE.test(fecha)) return badRequest("fecha_invalida");
  if (!HORA_RE.test(hora)) return badRequest("hora_invalida");
  if (nombre.length < 2 || nombre.length > 100) return badRequest("nombre_invalido");
  if (!EMAIL_RE.test(email) || email.length > 200) return badRequest("email_invalido");
  if (telefono.length < 10 || telefono.length > 15) return badRequest("telefono_invalido");
  if (fecha < getTodayMerida()) return badRequest("fecha_pasada");

  const admin = createAdminClient();

  const { data: service } = await admin
    .from("services")
    .select("id, nombre, duracion_minutos")
    .eq("id", serviceId)
    .eq("activo", true)
    .single();
  if (!service) {
    return NextResponse.json({ ok: false, error: "servicio_no_encontrado" }, { status: 404 });
  }

  // Hora local del paciente si está en otra zona y su hora realmente difiere.
  const { zona: zonaPedida, reconocida: zonaReconocida } = zonaClienteDeBody(body.zona_cliente);
  const enZona = zonaPedida ? horaMeridaEnZona(fecha, hora, zonaPedida) : null;
  const zonaCliente = zonaPedida && enZona && enZona.diferencia_minutos !== 0 ? zonaPedida : null;

  const citaRespuesta = {
    servicio: service.nombre,
    fecha,
    fecha_texto: formatFechaLong(fecha),
    hora,
    duracion_minutos: service.duracion_minutos,
    email_confirmacion: email,
    ...(zonaCliente && enZona
      ? {
          zona_cliente: zonaCliente,
          hora_cliente: enZona.hora,
          hora_cliente_texto: enZona.hora_texto,
          ...(enZona.fecha_distinta ? { fecha_cliente_texto: formatFechaLong(enZona.fecha) } : {}),
        }
      : {}),
    ...(!zonaReconocida
      ? { aviso_zona: "zona_cliente no es una zona IANA válida y se ignoró: la hora es de Mérida." }
      : {}),
  };

  // Idempotencia: si esta misma persona (por correo o teléfono) ya tiene una
  // cita activa de este servicio en esta fecha y hora, la reserva ya está
  // hecha. Se responde ok sin volver a guardar ni a enviar emails, en vez de
  // un 409 que el agente leería como «el horario ya se ocupó» (incidencia
  // 2026-12-04: el agente repitió la reserva tras un sticker).
  const { data: existentes, error: existentesError } = await admin
    .from("appointments")
    .select("email_cliente, telefono_cliente")
    .eq("service_id", serviceId)
    .eq("fecha", fecha)
    .eq("hora_inicio", hora)
    .in("estado", ["pending", "confirmed"]);
  if (existentesError) console.error("[agente/reservar] duplicado:", existentesError);
  const tel10 = telefono.slice(-10);
  const yaExistia = (existentes ?? []).some(
    (a) =>
      String(a.email_cliente ?? "").trim().toLowerCase() === email ||
      String(a.telefono_cliente ?? "").replace(/\D/g, "").slice(-10) === tel10,
  );
  if (yaExistia) {
    return NextResponse.json({ ok: true, ya_existia: true, cita: citaRespuesta });
  }

  const disponibilidad = await getAvailableSlots(admin, serviceId, fecha);
  if (!disponibilidad.ok) {
    return NextResponse.json({ ok: false, error: "servicio_no_encontrado" }, { status: 404 });
  }
  if (!disponibilidad.slots.includes(hora)) {
    return NextResponse.json(
      {
        ok: false,
        error: "horario_no_disponible",
        alternativas_mismo_dia: disponibilidad.slots.slice(0, 3),
      },
      { status: 409 },
    );
  }

  const saved = await saveAppointment(admin, {
    service: {
      id: service.id as string,
      nombre: service.nombre as string,
      duracion_minutos: service.duracion_minutos as number,
    },
    fecha,
    hora,
    nombre,
    email,
    telefono,
    origen: "whatsapp",
    zonaCliente,
    notify: true,
  });

  if (!saved.ok) {
    return NextResponse.json({ ok: false, error: "no_se_pudo_guardar" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, ya_existia: false, cita: citaRespuesta });
}
