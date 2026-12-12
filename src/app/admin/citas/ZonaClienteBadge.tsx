import { etiquetaZona, horaMeridaEnZona, isValidTimeZone } from "@/lib/timezone";

// Marca "Otra zona horaria" de una cita cuyo paciente está en una zona
// distinta a la de Mérida (appointments.zona_cliente, migración 009).
// fecha/hora siguen siendo de Mérida: el badge solo muestra, como referencia,
// qué hora es para el paciente. No pinta nada si no hay zona o no es válida.
export default function ZonaClienteBadge({
  zona,
  fecha,
  hora,
  detalle = false,
}: {
  zona: string | null | undefined;
  fecha: string;
  hora: string; // HH:MM o HH:MM:SS, hora de Mérida
  // true = muestra también la hora del paciente dentro de la marca.
  detalle?: boolean;
}) {
  if (!zona || !isValidTimeZone(zona)) return null;
  const h = hora.slice(0, 5);
  const local = horaMeridaEnZona(fecha, h, zona);
  const etiqueta = etiquetaZona(zona, fecha, h);
  const texto = `Paciente en ${etiqueta}: ${local.hora} h${local.fecha_distinta ? " (otro día)" : ""}`;
  return (
    <span
      title={texto}
      className="inline-flex items-center rounded-full border border-purple-3/40 bg-lavender px-2 py-0.5 text-[10px] font-medium text-purple-2"
    >
      Otra zona horaria{detalle ? ` · ${local.hora} h ${etiqueta}${local.fecha_distinta ? " (otro día)" : ""}` : ""}
    </span>
  );
}
