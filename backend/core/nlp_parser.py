"""
Motor Determinista de Inferencia Sintáctica y Heurística en Español (Texto -> Contrato Maestro JSON).
Transforma descripciones en lenguaje natural en español en un modelo relacional completo
con entidades, atributos tipados semánticamente, claves primarias subrogadas y relaciones 1:1, 1:N y N:M.
"""

from __future__ import annotations
import re
import unicodedata
from datetime import datetime
from typing import Dict, List, Optional, Set, Tuple

from backend.core.schema_model import (
    ColumnModel,
    MasterSchemaContract,
    RelationModel,
    TableModel,
)


def strip_accents(text: str) -> str:
    """Elimina tildes conservando la eñe o normalizando a ASCII limpio para identificadores."""
    text = text.replace("ñ", "n").replace("Ñ", "N")
    return "".join(
        c for c in unicodedata.normalize("NFD", text) if unicodedata.category(c) != "Mn"
    )


_WINDOWS_RESERVED_NAMES = frozenset(
    {"con", "prn", "aux", "nul"}
    | {f"com{i}" for i in range(1, 10)}
    | {f"lpt{i}" for i in range(1, 10)}
)


def to_snake_case(text: str) -> str:
    clean = strip_accents(text.lower().strip())
    clean = re.sub(r"[^a-z0-9]+", "_", clean)
    clean = re.sub(r"_+", "_", clean).strip("_")
    if clean in _WINDOWS_RESERVED_NAMES:
        return f"{clean}_db"
    return clean


def to_singular(word: str) -> str:
    """Convierte un sustantivo plural en español (snake_case) a su forma singular."""
    w = to_snake_case(word)
    irregulars = {
        "clientes": "cliente",
        "vehiculos": "vehiculo",
        "reparaciones": "reparacion",
        "piezas": "pieza",
        "facturas": "factura",
        "pagos": "pago",
        "pedidos": "pedido",
        "productos": "producto",
        "categorias": "categoria",
        "usuarios": "usuario",
        "libros": "libro",
        "autores": "autor",
        "prestamos": "prestamo",
        "socios": "socio",
        "ejemplares": "ejemplar",
        "pacientes": "paciente",
        "medicos": "medico",
        "citas": "cita",
        "consultas": "consulta",
        "recetas": "receta",
        "medicamentos": "medicamento",
        "estudiantes": "estudiante",
        "alumnos": "alumno",
        "profesores": "profesor",
        "cursos": "curso",
        "asignaturas": "asignatura",
        "matriculas": "matricula",
        "habitaciones": "habitacion",
        "reservas": "reserva",
        "huespedes": "huesped",
        "empleados": "empleado",
        "departamentos": "departamento",
        "proyectos": "proyecto",
        "tareas": "tarea",
        "proveedores": "proveedor",
        "almacenes": "almacen",
        "movimientos": "movimiento",
        "ventas": "venta",
        "compras": "compra",
        "envios": "envio",
        "direcciones": "direccion",
        "telefonos": "telefono",
        "historiales": "historial",
        "sedes": "sede",
        "permisos": "permiso",
        "licencias": "licencia",
        "sucursales": "sucursal",
        "centros": "centro",
        "mentores": "mentor",
        "clases": "clase",
        "bases": "base",
        "fases": "fase",
        "redes": "red",
        "meses": "mes",
    }
    if w in irregulars:
        return irregulars[w]
    if w.endswith("ciones"):
        return w[:-6] + "cion"
    if w.endswith("siones"):
        return w[:-6] + "sion"
    if w.endswith("ces"):
        return w[:-3] + "z"
    if w.endswith(("dres", "bres", "lles", "gres", "tres", "pres", "fres", "cres")):
        return w[:-1]
    if w.endswith("res") or w.endswith("les") or w.endswith("nes") or w.endswith("des"):
        return w[:-2]
    if w.endswith("s") and len(w) > 3:
        return w[:-1]
    return w


def to_plural(word: str) -> str:
    """Convierte un sustantivo singular en español (snake_case) a plural coherente."""
    w = to_snake_case(word)
    singular_to_plural = {
        "cliente": "clientes",
        "vehiculo": "vehiculos",
        "coche": "vehiculos",
        "auto": "vehiculos",
        "automovil": "vehiculos",
        "reparacion": "reparaciones",
        "pieza": "piezas",
        "repuesto": "piezas",
        "recambio": "piezas",
        "factura": "facturas",
        "pago": "pagos",
        "pedido": "pedidos",
        "producto": "productos",
        "articulo": "productos",
        "categoria": "categorias",
        "usuario": "usuarios",
        "libro": "libros",
        "autor": "autores",
        "prestamo": "prestamos",
        "socio": "socios",
        "lector": "socios",
        "ejemplar": "ejemplares",
        "paciente": "pacientes",
        "medico": "medicos",
        "doctor": "medicos",
        "cita": "citas",
        "consulta": "consultas",
        "receta": "recetas",
        "medicamento": "medicamentos",
        "estudiante": "estudiantes",
        "alumno": "estudiantes",
        "profesor": "profesores",
        "docente": "profesores",
        "curso": "cursos",
        "asignatura": "asignaturas",
        "materia": "asignaturas",
        "matricula": "matriculas",
        "inscripcion": "matriculas",
        "habitacion": "habitaciones",
        "reserva": "reservas",
        "huesped": "huespedes",
        "empleado": "empleados",
        "trabajador": "empleados",
        "departamento": "departamentos",
        "proyecto": "proyectos",
        "tarea": "tareas",
        "proveedor": "proveedores",
        "almacen": "almacenes",
        "movimiento": "movimientos",
        "venta": "ventas",
        "compra": "compras",
        "envio": "envios",
        "direccion": "direcciones",
        "telefono": "telefonos",
        "historial": "historiales",
    }
    if w in singular_to_plural:
        return singular_to_plural[w]
    if w in singular_to_plural.values():
        return w
    if w.endswith(("a", "e", "i", "o", "u")):
        return w + "s"
    if w.endswith("z"):
        return w[:-1] + "ces"
    if not w.endswith("s"):
        return w + "es"
    return w


# Catálogo heurístico de entidades conocidas con sus columnas base por defecto
ENTITY_DEFAULT_COLUMNS: Dict[str, List[Tuple[str, str]]] = {
    "clientes": [
        ("nombre", "Nombre completo o razón social del cliente"),
        ("dni", "Documento nacional de identidad único"),
        ("email", "Correo electrónico de contacto"),
        ("telefono", "Teléfono principal de contacto"),
        ("fecha_registro", "Fecha de alta en el sistema"),
        ("activo", "Indica si el cliente sigue activo"),
    ],
    "vehiculos": [
        ("matricula", "Matrícula o placa única del vehículo"),
        ("marca", "Fabricante del vehículo"),
        ("modelo", "Modelo comercial del vehículo"),
        ("anio", "Año de fabricación"),
        ("kilometraje", "Kilómetros registrados al ingreso"),
    ],
    "reparaciones": [
        ("codigo", "Código único de orden de reparación"),
        ("fecha_ingreso", "Fecha de entrada al taller"),
        ("diagnostico", "Descripción técnica de la avería y trabajos"),
        ("coste_mano_obra", "Importe de mano de obra"),
        ("total", "Importe total de la reparación"),
        ("completado", "Estado de finalización de la reparación"),
    ],
    "piezas": [
        ("codigo", "Referencia o SKU único del recambio"),
        ("nombre", "Nombre comercial de la pieza"),
        ("descripcion", "Especificaciones técnicas de la pieza"),
        ("precio", "Precio unitario de venta"),
        ("stock", "Unidades disponibles en inventario"),
        ("disponible", "Indica si la pieza está en catálogo activo"),
    ],
    "facturas": [
        ("codigo", "Número correlativo único de factura"),
        ("fecha_emision", "Fecha de emisión contable"),
        ("subtotal", "Base imponible antes de impuestos"),
        ("total", "Importe total facturado"),
        ("pagado", "Indica si la factura ha sido abonada"),
    ],
    "pagos": [
        ("fecha_pago", "Fecha y hora de la transacción"),
        ("importe", "Monto abonado"),
        ("metodo_pago", "Medio utilizado (Tarjeta, Transferencia, Efectivo)"),
        ("referencia", "Código de autorización bancaria"),
    ],
    "libros": [
        ("isbn", "Código internacional único ISBN"),
        ("titulo", "Título completo de la obra"),
        ("editorial", "Casa editorial de publicación"),
        ("anio_publicacion", "Año de edición"),
        ("stock", "Ejemplares disponibles en sala"),
        ("disponible", "Disponibilidad para préstamo"),
    ],
    "autores": [
        ("nombre", "Nombre completo del autor"),
        ("nacionalidad", "País de origen"),
        ("fecha_nacimiento", "Fecha de nacimiento"),
        ("biografia", "Reseña biográfica del autor"),
    ],
    "socios": [
        ("codigo", "Número de carné de biblioteca"),
        ("nombre", "Nombre y apellidos del lector"),
        ("email", "Correo electrónico del socio"),
        ("telefono", "Teléfono de contacto"),
        ("fecha_registro", "Fecha de inscripción"),
        ("activo", "Estado del carné de socio"),
    ],
    "prestamos": [
        ("fecha_prestamo", "Fecha de retirada del ejemplar"),
        ("fecha_vencimiento", "Fecha límite de devolución"),
        ("devuelto", "Indica si el libro ya fue devuelto"),
        ("observaciones", "Notas sobre el estado del ejemplar"),
    ],
    "productos": [
        ("codigo", "Código SKU del producto"),
        ("nombre", "Denominación comercial"),
        ("descripcion", "Ficha técnica del artículo"),
        ("precio", "Precio unitario de venta"),
        ("stock", "Existencias actuales en almacén"),
        ("activo", "Visible en catálogo"),
    ],
    "categorias": [
        ("nombre", "Nombre de la familia o categoría"),
        ("descripcion", "Descripción del grupo de artículos"),
    ],
    "pedidos": [
        ("codigo", "Número único de pedido"),
        ("fecha_pedido", "Fecha y hora de creación"),
        ("total", "Importe total de la orden"),
        ("estado", "Estado logístico del pedido"),
        ("pagado", "Confirmación de pago"),
    ],
    "proveedores": [
        ("nif", "Identificador fiscal de la empresa proveedora"),
        ("nombre", "Razón social del proveedor"),
        ("email", "Correo de pedidos comerciales"),
        ("telefono", "Teléfono de contacto"),
        ("ciudad", "Ciudad sede del proveedor"),
    ],
    "pacientes": [
        ("dni", "Documento de identidad del paciente"),
        ("nombre", "Nombre completo del paciente"),
        ("fecha_nacimiento", "Fecha de nacimiento"),
        ("email", "Correo electrónico"),
        ("telefono", "Teléfono de contacto"),
    ],
    "medicos": [
        ("codigo", "Número de colegiado médico"),
        ("nombre", "Nombre y apellidos del facultativo"),
        ("especialidad", "Especialidad clínica"),
        ("email", "Correo institucional"),
    ],
    "citas": [
        ("fecha_hora", "Fecha y hora programada de la consulta"),
        ("motivo", "Descripción del motivo de consulta"),
        ("diagnostico", "Observaciones clínicas y pauta"),
        ("coste", "Importe de la consulta"),
        ("completado", "Indica si la cita fue atendida"),
    ],
    "estudiantes": [
        ("dni", "Documento identificativo del estudiante"),
        ("nombre", "Nombre y apellidos"),
        ("email", "Correo académico"),
        ("fecha_nacimiento", "Fecha de nacimiento"),
        ("activo", "Matrícula activa"),
    ],
    "profesores": [
        ("dni", "Documento de identidad del docente"),
        ("nombre", "Nombre completo del profesor"),
        ("departamento_academico", "Área docente"),
        ("email", "Correo institucional"),
        ("salario", "Remuneración mensual bruta"),
    ],
    "cursos": [
        ("codigo", "Código académico del curso"),
        ("titulo", "Nombre de la materia o curso"),
        ("descripcion", "Programa y objetivos formativos"),
        ("creditos", "Número de créditos ECTS"),
        ("precio", "Importe de matrícula del curso"),
    ],
    "asignaturas": [
        ("codigo", "Código de asignatura"),
        ("nombre", "Denominación de la asignatura"),
        ("horas", "Carga lectiva en horas"),
        ("descripcion", "Temario de la asignatura"),
    ],
    "matriculas": [
        ("fecha_registro", "Fecha de formalización"),
        ("importe", "Coste de inscripción"),
        ("calificacion", "Nota final obtenida"),
        ("pagado", "Estado de abono de tasas"),
    ],
    "habitaciones": [
        ("codigo", "Número o código de habitación"),
        ("tipo", "Categoría (Individual, Doble, Suite)"),
        ("capacidad", "Número máximo de plazas"),
        ("precio", "Tarifa por noche"),
        ("disponible", "Estado operativo actual"),
    ],
    "reservas": [
        ("codigo", "Localizador único de reserva"),
        ("fecha_inicio", "Fecha de check-in"),
        ("fecha_fin", "Fecha de check-out"),
        ("total", "Importe total de la estancia"),
        ("confirmado", "Indica si la reserva está garantizada"),
    ],
    "huespedes": [
        ("dni", "Pasaporte o documento de identidad"),
        ("nombre", "Nombre completo del huésped"),
        ("email", "Correo electrónico"),
        ("telefono", "Teléfono móvil"),
    ],
    "empleados": [
        ("dni", "Documento nacional de identidad"),
        ("nombre", "Nombre y apellidos del trabajador"),
        ("cargo", "Puesto desempeñado"),
        ("email", "Correo corporativo"),
        ("salario", "Salario bruto mensual"),
        ("fecha_ingreso", "Fecha de contratación"),
        ("activo", "En plantilla activa"),
    ],
    "departamentos": [
        ("codigo", "Código interno del departamento"),
        ("nombre", "Nombre de la división o área"),
        ("presupuesto", "Dotación presupuestaria anual"),
    ],
    "proyectos": [
        ("codigo", "Código de proyecto"),
        ("nombre", "Título del proyecto"),
        ("descripcion", "Alcance y entregables"),
        ("fecha_inicio", "Fecha de arranque"),
        ("presupuesto", "Presupuesto asignado"),
        ("activo", "Estado de ejecución"),
    ],
    "tareas": [
        ("titulo", "Resumen de la tarea"),
        ("descripcion", "Detalle técnico de la actividad"),
        ("fecha_vencimiento", "Fecha límite de entrega"),
        ("horas", "Horas estimadas de esfuerzo"),
        ("completado", "Indica si la tarea finalizó"),
    ],
    "usuarios": [
        ("username", "Nombre de usuario único"),
        ("nombre", "Nombre completo"),
        ("email", "Correo electrónico verificado"),
        ("fecha_registro", "Fecha y hora de alta"),
        ("activo", "Cuenta habilitada"),
    ],
    "ventas": [
        ("codigo", "Número de ticket o operación"),
        ("fecha_venta", "Fecha y hora de la operación"),
        ("total", "Importe total cobrado"),
        ("pagado", "Confirmación de cobro"),
    ],
    "movimientos": [
        ("fecha_registro", "Marca temporal del movimiento"),
        ("tipo_movimiento", "Entrada, salida o ajuste"),
        ("cantidad", "Unidades afectadas"),
        ("importe", "Valor económico asociado"),
        ("observaciones", "Justificación del movimiento"),
    ],
}

HISTORICAL_KEYWORDS = {
    "factura",
    "facturas",
    "pago",
    "pagos",
    "pedido",
    "pedidos",
    "venta",
    "ventas",
    "movimiento",
    "movimientos",
    "historial",
    "historiales",
    "reparacion",
    "reparaciones",
    "prestamo",
    "prestamos",
    "matricula",
    "matriculas",
    "cita",
    "citas",
    "reserva",
    "reservas",
}

# Relaciones canónicas de dominio cuando las dos entidades aparecen en el texto
CANONICAL_DOMAIN_RELATIONS: List[Tuple[str, str, str, str]] = [
    # (parent_or_left, child_or_right, cardinality, verb_hint)
    ("clientes", "vehiculos", "1:N", "Un cliente puede registrar varios vehículos"),
    ("vehiculos", "reparaciones", "1:N", "Un vehículo acumula múltiples órdenes de reparación"),
    ("reparaciones", "piezas", "N:M", "En cada reparación se emplean distintas piezas y cada pieza sirve en varias reparaciones"),
    ("clientes", "facturas", "1:N", "Un cliente recibe múltiples facturas"),
    ("reparaciones", "facturas", "1:N", "Una reparación puede generar facturación asociada"),
    ("facturas", "pagos", "1:N", "Una factura puede liquidarse mediante uno o varios pagos"),
    ("clientes", "pedidos", "1:N", "Un cliente realiza múltiples pedidos"),
    ("pedidos", "productos", "N:M", "Un pedido incluye varios productos y un producto figura en múltiples pedidos"),
    ("categorias", "productos", "1:N", "Una categoría clasifica múltiples productos"),
    ("proveedores", "productos", "1:N", "Un proveedor suministra varios productos"),
    ("proveedores", "piezas", "1:N", "Un proveedor distribuye distintas piezas de recambio"),
    ("autores", "libros", "N:M", "Un autor escribe varios libros y una obra puede tener coautores"),
    ("socios", "prestamos", "1:N", "Un socio realiza múltiples préstamos a lo largo del tiempo"),
    ("libros", "prestamos", "1:N", "Un libro se presta en distintas ocasiones"),
    ("usuarios", "prestamos", "1:N", "Un usuario solicita múltiples préstamos"),
    ("pacientes", "citas", "1:N", "Un paciente agenda diversas citas médicas"),
    ("medicos", "citas", "1:N", "Un médico atiende múltiples citas en su agenda"),
    ("profesores", "cursos", "1:N", "Un profesor imparte uno o varios cursos"),
    ("profesores", "asignaturas", "1:N", "Un profesor imparte distintas asignaturas"),
    ("estudiantes", "cursos", "N:M", "Los estudiantes se inscriben en múltiples cursos"),
    ("estudiantes", "asignaturas", "N:M", "Los estudiantes cursan diversas asignaturas"),
    ("estudiantes", "matriculas", "1:N", "Un estudiante formaliza varias matrículas"),
    ("cursos", "matriculas", "1:N", "Un curso registra múltiples matrículas"),
    ("huespedes", "reservas", "1:N", "Un huésped efectúa varias reservas"),
    ("clientes", "reservas", "1:N", "Un cliente realiza distintas reservas"),
    ("habitaciones", "reservas", "1:N", "Una habitación se asigna a múltiples reservas en distintas fechas"),
    ("departamentos", "empleados", "1:N", "Un departamento agrupa a varios empleados"),
    ("empleados", "proyectos", "N:M", "Varios empleados colaboran en distintos proyectos"),
    ("proyectos", "tareas", "1:N", "Un proyecto se desglosa en múltiples tareas"),
    ("empleados", "tareas", "1:N", "Un empleado tiene asignadas varias tareas"),
    ("clientes", "ventas", "1:N", "Un cliente protagoniza diversas ventas"),
    ("productos", "movimientos", "1:N", "Un producto registra múltiples movimientos de inventario"),
]


def infer_column_type(col_name: str) -> Dict[str, object]:
    """
    Diccionario semántico determinista que deduce el tipo SQL óptimo, longitud,
    unicidad, nulabilidad, valor por defecto y explicación didáctica según el nombre del atributo.
    """
    c = to_snake_case(col_name)

    # 1. Dinero / importes -> DECIMAL(10,2)
    money_tokens = (
        "precio",
        "coste",
        "costo",
        "importe",
        "salario",
        "sueldo",
        "total",
        "subtotal",
        "monto",
        "tarifa",
        "cuota",
        "presupuesto",
        "comision",
    )
    if any(tok in c for tok in money_tokens):
        return {
            "data_type": "DECIMAL(10,2)",
            "length": None,
            "nullable": False,
            "default_value": "0.00",
            "is_unique": False,
            "tutor_explanation": (
                f"El atributo '{c}' representa un valor monetario. Se utiliza DECIMAL(10,2) "
                "en lugar de FLOAT para garantizar precisión decimal exacta en cálculos contables sin errores de redondeo binario."
            ),
        }

    # 2. Fechas y marcas de tiempo -> DATE / DATETIME
    datetime_tokens = ("fecha_hora", "registro", "creado", "actualizado", "timestamp", "fecha_pago", "fecha_pedido", "fecha_venta")
    if any(tok in c for tok in datetime_tokens):
        return {
            "data_type": "DATETIME",
            "length": None,
            "nullable": False,
            "default_value": "CURRENT_TIMESTAMP",
            "is_unique": False,
            "tutor_explanation": (
                f"La columna '{c}' registra un instante temporal con fecha y hora (DATETIME), "
                "ideal para trazabilidad cronológica y auditoría de eventos."
            ),
        }

    date_tokens = ("fecha", "nacimiento", "vencimiento", "inicio", "fin", "baja", "ingreso", "emision", "prestamo")
    if any(tok in c for tok in date_tokens):
        return {
            "data_type": "DATE",
            "length": None,
            "nullable": True if "baja" in c else False,
            "default_value": None,
            "is_unique": False,
            "tutor_explanation": (
                f"La columna '{c}' almacena una fecha de calendario (DATE), permitiendo ordenar cronológicamente "
                "y calcular intervalos de días de forma nativa en SQL."
            ),
        }

    # 3. Identificadores únicos naturales -> VARCHAR con UNIQUE
    unique_tokens = ("email", "correo", "dni", "nif", "cif", "nie", "pasaporte", "matricula", "isbn", "codigo", "sku", "username", "referencia")
    if any(c == tok or c.startswith(tok + "_") or c.endswith("_" + tok) for tok in unique_tokens):
        return {
            "data_type": "VARCHAR",
            "length": 120,
            "nullable": False,
            "default_value": None,
            "is_unique": True,
            "tutor_explanation": (
                f"'{c}' es un identificador de negocio natural. Aunque la tabla tiene su clave primaria 'id', "
                "la restricción UNIQUE impide que existan dos registros con el mismo valor."
            ),
        }

    # 4. Estados binarios -> BOOLEAN
    bool_tokens = ("activo", "pagado", "disponible", "devuelto", "completado", "confirmado", "verificado", "entregado")
    if c in bool_tokens or c.startswith("es_") or c.startswith("tiene_"):
        default_bool = "0" if c in ("pagado", "devuelto", "completado") else "1"
        return {
            "data_type": "BOOLEAN",
            "length": None,
            "nullable": False,
            "default_value": default_bool,
            "is_unique": False,
            "tutor_explanation": (
                f"'{c}' modela un estado lógico binario (Verdadero/Falso). En SQLite se almacena como 1 o 0 "
                "y permite filtrar estados rápidamente sin ambigüedades de texto."
            ),
        }

    # 5. Textos largos -> TEXT
    text_tokens = (
        "descripcion",
        "observaciones",
        "notas",
        "comentario",
        "comentarios",
        "diagnostico",
        "detalle",
        "biografia",
        "contenido",
        "resumen",
        "motivo",
    )
    if any(tok in c for tok in text_tokens):
        return {
            "data_type": "TEXT",
            "length": None,
            "nullable": True,
            "default_value": None,
            "is_unique": False,
            "tutor_explanation": (
                f"'{c}' está pensado para texto libre extenso (TEXT), sin límite rígido de caracteres."
            ),
        }

    # 6. Cantidades y enteros -> INTEGER
    int_tokens = (
        "stock",
        "cantidad",
        "unidades",
        "capacidad",
        "aforo",
        "edad",
        "anio",
        "kilometraje",
        "creditos",
        "horas",
        "duracion",
        "plazas",
        "asientos",
        "ejemplares",
        "piso",
        "planta",
        "nivel",
        "orden",
        "visitas",
        "puntuacion",
        "dorsal",
        "numero",
        "puntos",
    )
    if any(tok in c for tok in int_tokens):
        return {
            "data_type": "INTEGER",
            "length": None,
            "nullable": False,
            "default_value": "0" if "stock" in c or "cantidad" in c else None,
            "is_unique": False,
            "tutor_explanation": (
                f"'{c}' representa una magnitud entera (INTEGER), apta para conteos, sumas e inventario."
            ),
        }

    # 7. Calificaciones o decimales no monetarios
    dec_tokens = (
        "calificacion",
        "nota",
        "porcentaje",
        "peso",
        "altura",
        "superficie",
        "distancia",
        "velocidad",
        "temperatura",
        "descuento",
        "tasa",
        "comision",
        "latitud",
        "longitud",
    )
    if any(tok in c for tok in dec_tokens):
        return {
            "data_type": "DECIMAL(5,2)",
            "length": None,
            "nullable": True,
            "default_value": None,
            "is_unique": False,
            "tutor_explanation": f"'{c}' almacena un valor numérico con decimales controlados.",
        }

    # 7b. Textos largos adicionales
    if any(tok in c for tok in ("bio", "resumen", "contenido", "detalle", "historial", "mensaje", "instruccion")):
        return {
            "data_type": "TEXT",
            "length": None,
            "nullable": True,
            "default_value": None,
            "is_unique": False,
            "tutor_explanation": f"'{c}' almacena texto extenso de longitud variable (TEXT).",
        }

    # 8. Por defecto: cadena de texto acotada VARCHAR(150)
    return {
        "data_type": "VARCHAR",
        "length": 150,
        "nullable": False if c in ("nombre", "titulo", "marca", "modelo") else True,
        "default_value": None,
        "is_unique": False,
        "tutor_explanation": (
            f"'{c}' almacena texto estructurado corto (VARCHAR) con longitud máxima definida."
        ),
    }


def build_column(
    name: str,
    description: str = "",
    force_type: Optional[str] = None,
    is_pk: bool = False,
    is_fk: bool = False,
    fk_target_table: Optional[str] = None,
    fk_target_column: Optional[str] = None,
) -> ColumnModel:
    col_name = to_snake_case(name)
    if is_pk:
        return ColumnModel(
            name=col_name,
            data_type="INTEGER",
            nullable=False,
            is_pk=True,
            auto_increment=True,
            description=description or "Identificador único subrogado de la tabla",
            tutor_explanation=(
                f"Clave Primaria Subrogada ('{col_name}'): garantiza que cada fila tenga un número único "
                "irrepetible asignado automáticamente por el motor, independiente de si cambian otros datos."
            ),
        )
    if is_fk and fk_target_table:
        return ColumnModel(
            name=col_name,
            data_type="INTEGER",
            nullable=False,
            is_fk=True,
            fk_target_table=fk_target_table,
            fk_target_column=fk_target_column or "id",
            description=description or f"Referencia relacional hacia {fk_target_table}.id",
            tutor_explanation=(
                f"Clave Foránea ('{col_name}'): conecta cada registro de esta tabla con un registro real "
                f"de la tabla '{fk_target_table}', impidiendo referencias huérfanas."
            ),
        )

    sem = infer_column_type(col_name)
    dtype = force_type if force_type else str(sem["data_type"])
    return ColumnModel(
        name=col_name,
        data_type=dtype,
        length=sem["length"] if not force_type else None,
        nullable=bool(sem["nullable"]),
        default_value=sem["default_value"],  # type: ignore[arg-type]
        is_unique=bool(sem["is_unique"]),
        description=description or f"Atributo {col_name.replace('_', ' ')}",
        tutor_explanation=str(sem["tutor_explanation"]),
    )


class SpanishNLPParser:
    """
    Motor determinista de análisis sintáctico y heurístico para transformar descripciones
    en lenguaje natural en español a una instancia del Contrato Maestro JSON.
    """

    STOPWORDS_ENTITIES = {
        "sistema",
        "programa",
        "base",
        "datos",
        "tabla",
        "tablas",
        "entidad",
        "entidades",
        "registro",
        "registros",
        "gestion",
        "control",
        "aplicacion",
        "proyecto",
        "taller",
        "mecanico",
        "clinica",
        "biblioteca",
        "tienda",
        "escuela",
        "universidad",
        "hotel",
        "empresa",
        "negocio",
        "informacion",
        "proceso",
        "relacion",
        "relaciones",
        "varios",
        "varias",
        "distintos",
        "distintas",
        "muchos",
        "muchas",
        "cada",
        "donde",
        "como",
        "para",
        "con",
        "sin",
        "por",
        "una",
        "uno",
        "unos",
        "unas",
        "los",
        "las",
        "del",
    }

    KNOWN_ATTRIBUTE_WORDS = {
        "nombre",
        "apellidos",
        "dni",
        "nif",
        "cif",
        "email",
        "correo",
        "telefono",
        "telefono_1",
        "telefono_2",
        "direccion",
        "direccion_1",
        "direccion_2",
        "ciudad",
        "precio",
        "coste",
        "costo",
        "importe",
        "salario",
        "sueldo",
        "total",
        "subtotal",
        "stock",
        "cantidad",
        "unidades",
        "capacidad",
        "fecha",
        "fecha_nacimiento",
        "fecha_registro",
        "fecha_ingreso",
        "fecha_emision",
        "fecha_inicio",
        "fecha_fin",
        "descripcion",
        "observaciones",
        "notas",
        "comentario",
        "diagnostico",
        "codigo",
        "sku",
        "isbn",
        "matricula",
        "marca",
        "modelo",
        "anio",
        "kilometraje",
        "titulo",
        "editorial",
        "especialidad",
        "cargo",
        "activo",
        "pagado",
        "disponible",
        "completado",
        "confirmado",
        "estado",
        "tipo",
        "creditos",
        "horas",
        "calificacion",
    }

    ATTRIBUTE_STOPWORDS = {
        "un", "una", "unos", "unas", "el", "la", "los", "las", "su", "sus", "de", "del",
        "en", "por", "para", "con", "sin", "sobre", "entre", "hacia", "desde", "que",
        "como", "donde", "cuando", "cual", "este", "esta", "estos", "estas", "ese", "esa",
        "uno", "dos", "tres", "varios", "varias", "muchos", "muchas", "distintos", "distintas",
        "multiples", "cada", "todo", "toda", "todos", "todas", "otro", "otra", "otros", "otras",
        "mas", "menos", "muy", "tambien", "ademas", "solo", "solamente", "respectivo", "respectiva",
        "the", "and", "for", "with", "from", "that", "this", "each", "many", "several", "multiple",
        "their", "has", "have", "are", "was", "were", "can", "will", "not", "all", "any", "one",
        "campo", "campos", "atributo", "atributos", "columna", "columnas", "dato", "datos",
        "field", "fields", "attribute", "attributes", "column", "columns", "data",
        "obligatorio", "obligatoria", "opcional", "unico", "unica", "nulo", "valor", "valores",
        "required", "optional", "unique", "null", "value", "values", "default", "defecto",
    }

    def parse_text_to_schema(
        self,
        text: str,
        db_name: Optional[str] = None,
        dialect: str = "sqlite",
        strict_mode: bool = False,
        preserve_db_name: bool = False,
        natural_pk: bool = False,
    ) -> MasterSchemaContract:
        raw_text = (text or "").strip()
        if not raw_text:
            raw_text = (
                "Necesito gestionar un taller mecánico donde los clientes traen varios vehículos, "
                "cada vehículo tiene reparaciones y en cada reparación se utilizan distintas piezas con un precio y stock."
            )

        # Modo 1a (Prioritario): Notación relacional compacta TABLA(col1 PK, col2 VARCHAR(50), ...)
        if self._is_compact_relational_spec(raw_text):
            return self._parse_compact_relational_spec(
                raw_text, db_name=db_name, dialect=dialect, preserve_db_name=preserve_db_name
            )

        # Modo 1b (Prioritario): Especificación Estructurada Explícita (Tabla <NOMBRE> + columnas tipadas)
        if self._is_structured_spec(raw_text):
            return self._parse_structured_specification(
                raw_text, db_name=db_name, dialect=dialect, preserve_db_name=preserve_db_name
            )

        # Modo 1c (Prioritario): Enunciado Narrativo Académico con cláusulas "De cada ENTIDAD se guarda/anota..."
        if self._is_academic_narrative_spec(raw_text):
            return self._parse_academic_narrative_spec(
                raw_text,
                db_name=db_name,
                dialect=dialect,
                strict_mode=strict_mode,
                preserve_db_name=preserve_db_name,
                natural_pk=natural_pk,
            )

        norm_text = strip_accents(raw_text.lower())

        # 1. Detectar título y nombre de base de datos según el dominio mencionado
        inferred_db_name, inferred_title = self._infer_project_identity(raw_text, norm_text, db_name)
        if preserve_db_name and db_name and to_snake_case(db_name):
            inferred_db_name = to_snake_case(db_name)
            inferred_title = inferred_db_name.replace("_", " ").title()

        # 2. Detectar entidades mencionadas en el texto
        detected_entities = self._detect_entities(norm_text)
        if not detected_entities:
            # Fallback si el usuario escribió una frase muy corta o abstracta
            detected_entities = ["clientes", "vehiculos", "reparaciones", "piezas"]

        # 3. Extraer atributos explícitos solicitados por el usuario para cada entidad
        explicit_attrs, explicit_type_overrides = self._extract_explicit_attributes(
            norm_text, detected_entities
        )

        # 4. Construir tablas iniciales con su PK subrogada y columnas (Estricto vs. Enriquecido)
        tables_by_name: Dict[str, TableModel] = {}
        for idx, ent_name in enumerate(detected_entities):
            cols: List[ColumnModel] = [
                build_column("id", f"Identificador único de {ent_name}", is_pk=True)
            ]
            existing_col_names: Set[str] = {"id"}

            if strict_mode:
                for exp_col in explicit_attrs.get(ent_name, []):
                    if exp_col not in existing_col_names:
                        override_type = explicit_type_overrides.get((ent_name, exp_col))
                        cols.append(
                            build_column(
                                exp_col,
                                f"Atributo explícito '{exp_col}' de {to_singular(ent_name)}",
                                force_type=override_type,
                            )
                        )
                        existing_col_names.add(exp_col)
                if len(cols) == 1:
                    cols.append(build_column("nombre", f"Nombre de {to_singular(ent_name)}"))
                    existing_col_names.add("nombre")
            else:
                for base_col, base_desc in ENTITY_DEFAULT_COLUMNS.get(ent_name, [
                    ("codigo", f"Código identificador de {to_singular(ent_name)}"),
                    ("nombre", f"Nombre o título de {to_singular(ent_name)}"),
                    ("descripcion", f"Descripción detallada de {to_singular(ent_name)}"),
                    ("fecha_registro", f"Fecha de alta de {to_singular(ent_name)}"),
                    ("activo", f"Estado activo de {to_singular(ent_name)}"),
                ]):
                    if base_col not in existing_col_names:
                        override_type = explicit_type_overrides.get((ent_name, base_col))
                        cols.append(build_column(base_col, base_desc, force_type=override_type))
                        existing_col_names.add(base_col)

                for exp_col in explicit_attrs.get(ent_name, []):
                    if exp_col not in existing_col_names:
                        override_type = explicit_type_overrides.get((ent_name, exp_col))
                        cols.append(
                            build_column(
                                exp_col,
                                f"Atributo '{exp_col}' especificado en el requerimiento",
                                force_type=override_type,
                            )
                        )
                        existing_col_names.add(exp_col)

            is_hist = ent_name in HISTORICAL_KEYWORDS or to_singular(ent_name) in HISTORICAL_KEYWORDS
            col_grid_x = 70.0 + (idx % 3) * 350.0
            col_grid_y = 70.0 + (idx // 3) * 320.0

            tables_by_name[ent_name] = TableModel(
                name=ent_name,
                description=f"Entidad principal que almacena los registros de {ent_name.replace('_', ' ')}.",
                is_associative=False,
                is_historical=is_hist,
                position_x=col_grid_x,
                position_y=col_grid_y,
                columns=cols,
                indexes=[],
                tutor_explanation=(
                    f"La tabla '{ent_name}' representa una entidad sustantiva del dominio. "
                    f"Cada fila corresponde a un '{to_singular(ent_name)}' único identificado por su clave primaria 'id'."
                ),
            )

        # 5. Inferir relaciones (1:N, N:M, 1:1) a partir de patrones verbales y semántica de dominio
        relations: List[RelationModel] = []
        self._infer_and_inject_relations(norm_text, detected_entities, tables_by_name, relations)

        # Recalcular posiciones en un layout topológico limpio para el lienzo ER
        ordered_tables = list(tables_by_name.values())
        self._layout_tables_cleanly(ordered_tables)

        contract = MasterSchemaContract(
            db_name=inferred_db_name,
            title=inferred_title,
            description=raw_text,
            source_prompt=raw_text,
            dialect=dialect,  # type: ignore[arg-type]
            is_deployed=False,
            version=1,
            updated_at=datetime.now().isoformat(timespec="seconds"),
            tables=ordered_tables,
            relations=relations,
            audit_alerts=[],
            tutor_metadata={
                "nlp_summary": (
                    f"Se analizaron las oraciones en español detectando {len(ordered_tables)} tablas "
                    f"(incluyendo tablas intermedias N:M) y {len(relations)} vínculos de integridad referencial."
                ),
                "detected_entities": detected_entities,
            },
        )
        return contract

    def _extract_explicit_db_raw(self, raw_text: str) -> Optional[str]:
        """Extrae el identificador literal declarado para la BD preservando mayúsculas/minúsculas."""
        stop = {
            "para", "con", "de", "del", "que", "en", "donde", "sobre", "la", "el",
            "un", "una", "los", "las", "por", "como", "segun", "mediante", "sin",
            "for", "with", "of", "that", "in", "where", "about", "the", "a", "an", "to",
        }
        patterns = [
            r"base\s+de\s+datos\s+(?:llamada|denominada|nombrada)\s+[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"crear\s+(?:una\s+|la\s+)?base\s+de\s+datos\s+(?:llamada\s+|denominada\s+|nombrada\s+)?[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"\bbd\s+(?:llamada|denominada|nombrada)\s+[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"esquema\s+(?:llamado|denominado|nombrado)\s+[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"database\s+(?:called|named)\s+[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"create\s+(?:a\s+|the\s+)?database\s+(?:called\s+|named\s+)?[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
            r"schema\s+(?:called|named)\s+[`\"'«]?([A-Za-z_][A-Za-z0-9_]*)[`\"'»]?",
        ]
        for pat in patterns:
            m = re.search(pat, raw_text, flags=re.IGNORECASE)
            if m:
                raw_ident = m.group(1).strip()
                cand = to_snake_case(raw_ident)
                if cand and cand not in stop:
                    return raw_ident
        return None

    def _extract_explicit_db_name(self, raw_text: str) -> Optional[str]:
        """Extrae el nombre explícito de la base de datos en snake_case."""
        raw_ident = self._extract_explicit_db_raw(raw_text)
        return to_snake_case(raw_ident) if raw_ident else None

    def _infer_project_identity(
        self, raw_text: str, norm_text: str, explicit_db_name: Optional[str]
    ) -> Tuple[str, str]:
        declared_db = self._extract_explicit_db_name(raw_text)
        if declared_db:
            return declared_db, f"Base de Datos {declared_db.replace('_', ' ').title()}"

        # Detectar nombre propio tras sustantivo de negocio ("La autoescuela ConduceYa...", "La clínica Sanitas...")
        m_brand = re.search(
            r"\b(?:autoescuela|empresa|cl[ií]nica|hospital|biblioteca|tienda|restaurante|hotel|gimnasio|academia|escuela|colegio|universidad|club|polideportivo|agencia|compa[nñ][ií]a|banco)\s+([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑ0-9_]{2,28})\b",
            raw_text,
        )
        if m_brand:
            brand_raw = m_brand.group(1).strip()
            brand_slug = to_snake_case(brand_raw)
            if brand_slug and brand_slug not in ("municipal", "nacional", "provincial", "local", "central", "general"):
                return (to_snake_case(explicit_db_name) if explicit_db_name else brand_slug, f"Base de Datos {brand_raw}")

        domain_patterns = [
            (r"taller\s+mecanico", "taller_mecanico", "Gestión de Taller Mecánico"),
            (r"biblioteca", "biblioteca_municipal", "Sistema de Biblioteca y Préstamos"),
            (r"clinica|hospital|consultorio|medic", "clinica_medica", "Gestión de Clínica Médica"),
            (r"universidad|escuela|colegio|academia|curso", "academia_cursos", "Gestión Académica y Matrículas"),
            (r"hotel|reserva|habitacion", "hotel_reservas", "Sistema de Reservas de Hotel"),
            (r"tienda|comercio|inventario|almacen|pedido|producto", "comercio_inventario", "Gestión de Inventario y Pedidos"),
            (r"recursos\s+humanos|empleado|departamento", "rrhh_proyectos", "Gestión de Empleados y Proyectos"),
        ]
        for pat, slug, title in domain_patterns:
            if re.search(pat, norm_text):
                return (to_snake_case(explicit_db_name) if explicit_db_name else slug, title)

        if explicit_db_name:
            clean_db = to_snake_case(explicit_db_name)
            return clean_db, clean_db.replace("_", " ").title()

        return "proyecto_relacional", "Proyecto Relacional ChemySQL"

    def _detect_entities(self, norm_text: str) -> List[str]:
        found: List[str] = []

        # 1. Buscar entidades conocidas en el catálogo en orden de aparición en el texto
        known_candidates: List[Tuple[int, str]] = []
        all_known_nouns = set(ENTITY_DEFAULT_COLUMNS.keys())
        synonyms = {
            "coche": "vehiculos",
            "coches": "vehiculos",
            "auto": "vehiculos",
            "autos": "vehiculos",
            "automovil": "vehiculos",
            "automoviles": "vehiculos",
            "repuesto": "piezas",
            "repuestos": "piezas",
            "recambio": "piezas",
            "recambios": "piezas",
            "lector": "socios",
            "lectores": "socios",
            "alumno": "estudiantes",
            "alumnos": "estudiantes",
            "docente": "profesores",
            "docentes": "profesores",
            "doctor": "medicos",
            "doctores": "medicos",
            "trabajador": "empleados",
            "trabajadores": "empleados",
            "articulo": "productos",
            "articulos": "productos",
            # Sinónimos en inglés (Opción B bilingüe)
            "customer": "clientes",
            "customers": "clientes",
            "client": "clientes",
            "clients": "clientes",
            "vehicle": "vehiculos",
            "vehicles": "vehiculos",
            "car": "vehiculos",
            "cars": "vehiculos",
            "repair": "reparaciones",
            "repairs": "reparaciones",
            "part": "piezas",
            "parts": "piezas",
            "invoice": "facturas",
            "invoices": "facturas",
            "payment": "pagos",
            "payments": "pagos",
            "order": "pedidos",
            "orders": "pedidos",
            "product": "productos",
            "products": "productos",
            "category": "categorias",
            "categories": "categorias",
            "supplier": "proveedores",
            "suppliers": "proveedores",
            "book": "libros",
            "books": "libros",
            "author": "autores",
            "authors": "autores",
            "member": "socios",
            "members": "socios",
            "loan": "prestamos",
            "loans": "prestamos",
            "patient": "pacientes",
            "patients": "pacientes",
            "appointment": "citas",
            "appointments": "citas",
            "student": "estudiantes",
            "students": "estudiantes",
            "teacher": "profesores",
            "teachers": "profesores",
            "course": "cursos",
            "courses": "cursos",
            "room": "habitaciones",
            "rooms": "habitaciones",
            "booking": "reservas",
            "bookings": "reservas",
            "reservation": "reservas",
            "reservations": "reservas",
            "employee": "empleados",
            "employees": "empleados",
            "department": "departamentos",
            "departments": "departamentos",
            "project": "proyectos",
            "projects": "proyectos",
            "task": "tareas",
            "tasks": "tareas",
            "user": "usuarios",
            "users": "usuarios",
        }

        for plural_ent in all_known_nouns:
            sing_ent = to_singular(plural_ent)
            match = re.search(rf"\b({plural_ent}|{sing_ent})\b", norm_text)
            if match:
                known_candidates.append((match.start(), plural_ent))

        for syn_word, target_ent in synonyms.items():
            match = re.search(rf"\b{syn_word}\b", norm_text)
            if match:
                known_candidates.append((match.start(), target_ent))

        known_candidates.sort(key=lambda x: x[0])
        for _, ent in known_candidates:
            if ent not in found:
                found.append(ent)

        # 2. Detectar entidades nuevas mediante patrones sintácticos explícitos:
        # "tabla X", "entidad X", "los/las X traen/tienen/realizan/...", "cada X tiene", "varios/varias/distintos/distintas X"
        syntactic_patterns = [
            r"\b(?:tabla|entidad|modulo)\s+(?:de\s+)?([a-z]{3,20})\b",
            r"\b(?:los|las)\s+([a-z]{4,20})\s+(?:traen|tienen|realizan|hacen|compran|solicitan|registran|pueden|reciben|cursan|atienden)",
            r"\bcada\s+([a-z]{4,20})\s+(?:tiene|posee|incluye|contiene|genera|pertenece|realiza)",
            r"\b(?:varios|varias|distintos|distintas|muchos|muchas|multiples)\s+([a-z]{4,20})\b",
        ]
        for pat in syntactic_patterns:
            for m in re.finditer(pat, norm_text):
                candidate = m.group(1)
                if candidate in synonyms:
                    mapped = synonyms[candidate]
                    if mapped not in found:
                        found.append(mapped)
                    continue
                if (
                    candidate not in self.STOPWORDS_ENTITIES
                    and candidate not in self.KNOWN_ATTRIBUTE_WORDS
                ):
                    plural_cand = to_plural(candidate)
                    if plural_cand in synonyms:
                        mapped = synonyms[plural_cand]
                        if mapped not in found:
                            found.append(mapped)
                        continue
                    if (
                        plural_cand not in found
                        and plural_cand not in self.STOPWORDS_ENTITIES
                        and to_singular(plural_cand) not in self.KNOWN_ATTRIBUTE_WORDS
                    ):
                        found.append(plural_cand)

        return found

    def _extract_explicit_attributes(
        self, norm_text: str, entities: List[str]
    ) -> Tuple[Dict[str, List[str]], Dict[Tuple[str, str], str]]:
        """
        Detecta atributos explícitos asociados a una entidad en frases como:
        'piezas con un precio y stock', 'clientes con telefono_1, telefono_2 y direccion_1',
        'facturas con importe en float'.
        """
        attrs_by_entity: Dict[str, List[str]] = {e: [] for e in entities}
        type_overrides: Dict[Tuple[str, str], str] = {}

        if not entities:
            return attrs_by_entity, type_overrides

        # Buscar cláusulas "ENTIDAD ... con/tiene/campos/atributos/with/having ATRIBUTO1, ATRIBUTO2 y ATRIBUTO3"
        all_entity_tokens = set(entities) | {to_singular(e) for e in entities}
        for ent in entities:
            sing = to_singular(ent)
            other_entities = [o for o in all_entity_tokens if o not in (ent, sing)]
            other_ent_regex = rf"\b(?:{'|'.join(re.escape(o) for o in other_entities)})\b" if other_entities else r"$"
            pattern = rf"\b(?:{ent}|{sing})\b\s+(?:con|tiene|tienen|incluyendo|atributos|campos|with|having|has|have|fields|columns)\s+([^.;]+)"
            for m in re.finditer(pattern, norm_text):
                segment = m.group(1)
                segment = re.split(
                    rf"(?:\b(?:donde|cada|que\s+se\s+relaciona|relacionado|pertenece|supervisa|y\s+cada|y\s+los|y\s+las|agendan|realizan|traen|tienen|atendidas|atendidos|where|each|belongs|supervises)\b|{other_ent_regex})",
                    segment,
                )[0]
                tokens = re.findall(r"\b([a-z][a-z0-9_]{2,28})\b", segment)
                for idx, tok in enumerate(tokens):
                    if tok in self.ATTRIBUTE_STOPWORDS or tok in self.STOPWORDS_ENTITIES:
                        continue
                    if tok in ("float", "real", "text", "varchar", "integer", "int", "decimal", "numeric", "date", "datetime", "boolean", "char"):
                        if attrs_by_entity[ent]:
                            prev_attr = attrs_by_entity[ent][-1]
                            type_overrides[(ent, prev_attr)] = tok.upper()
                        continue
                    if tok in entities or to_plural(tok) in entities or tok in all_entity_tokens:
                        continue
                    if tok not in attrs_by_entity[ent]:
                        attrs_by_entity[ent].append(tok)

        # Detectar patrones explícitos de prueba de 1FN como telefono_1, telefono_2 en cualquier parte del texto
        numbered_cols = re.findall(r"\b([a-z]+_[123])\b", norm_text)
        if numbered_cols and entities:
            target_ent = entities[0]
            for ncol in numbered_cols:
                if ncol not in attrs_by_entity[target_ent]:
                    attrs_by_entity[target_ent].append(ncol)

        return attrs_by_entity, type_overrides

    def _infer_and_inject_relations(
        self,
        norm_text: str,
        entities: List[str],
        tables_by_name: Dict[str, TableModel],
        relations: List[RelationModel],
    ) -> None:
        connected_pairs: Set[Tuple[str, str]] = set()

        default_on_delete = "CASCADE" if re.search(r"\b(?:en\s+cascada|on\s+delete\s+cascade|borrado\s+en\s+cascada)\b", norm_text) else "RESTRICT"

        def add_1n_relation(
            parent_table: str,
            child_table: str,
            explanation: str,
            on_delete: Optional[str] = None,
            cardinality: str = "1:N",
        ) -> None:
            effective_on_delete = on_delete or default_on_delete
            if parent_table == child_table:
                return
            pair = tuple(sorted([parent_table, child_table]))
            if pair in connected_pairs:
                return
            connected_pairs.add(pair)

            fk_col_name = f"{to_singular(parent_table)}_id"
            child_tbl = tables_by_name[child_table]
            if not any(c.name == fk_col_name for c in child_tbl.columns):
                fk_col = build_column(
                    fk_col_name,
                    description=f"Clave foránea hacia {parent_table}.id",
                    is_fk=True,
                    fk_target_table=parent_table,
                    fk_target_column="id",
                )
                if cardinality == "1:1":
                    fk_col.is_unique = True
                insert_pos = 1
                while insert_pos < len(child_tbl.columns) and child_tbl.columns[insert_pos].is_fk:
                    insert_pos += 1
                child_tbl.columns.insert(insert_pos, fk_col)

            rel_id = f"rel_{child_table}_{parent_table}"
            relations.append(
                RelationModel(
                    id=rel_id,
                    source_table=child_table,
                    source_column=fk_col_name,
                    target_table=parent_table,
                    target_column="id",
                    cardinality=cardinality,  # type: ignore[arg-type]
                    on_delete=effective_on_delete,  # type: ignore[arg-type]
                    on_update="CASCADE",
                    tutor_explanation=(
                        f"{explanation}. En una relación {cardinality}, la clave foránea "
                        f"'{fk_col_name}' se coloca en '{child_table}'"
                        + (" con restricción UNIQUE para garantizar 1:1." if cardinality == "1:1" else ".")
                    ),
                )
            )

        def add_reflexive_relation(table_name: str, fk_col_name: str, explanation: str) -> None:
            tbl = tables_by_name[table_name]
            if any(c.name == fk_col_name for c in tbl.columns):
                return
            fk_col = build_column(
                fk_col_name,
                description=f"Autorreferencia jerárquica hacia {table_name}.id",
                is_fk=True,
                fk_target_table=table_name,
                fk_target_column="id",
            )
            fk_col.nullable = True
            tbl.columns.insert(1, fk_col)
            relations.append(
                RelationModel(
                    id=f"rel_{table_name}_{fk_col_name}_self",
                    source_table=table_name,
                    source_column=fk_col_name,
                    target_table=table_name,
                    target_column="id",
                    cardinality="1:N",
                    on_delete="SET NULL",
                    on_update="CASCADE",
                    tutor_explanation=f"{explanation} (relación reflexiva nullable '{fk_col_name}' -> '{table_name}.id').",
                )
            )

        for ent in entities:
            if ent == "empleados" and re.search(r"\b(?:jefe|supervisor|supervisa|reporta|encargado|manager|reports\s+to)\b", norm_text):
                add_reflexive_relation(ent, "jefe_id", "Jerarquía interna de supervisión entre empleados")
            elif ent == "categorias" and re.search(r"\b(?:subcategoria|subcategorias|categoria\s+padre|parent\s+category|jerarquia)\b", norm_text):
                add_reflexive_relation(ent, "categoria_padre_id", "Jerarquía de categorías y subcategorías")

        for e1 in entities:
            s1 = to_singular(e1)
            for e2 in entities:
                if e1 == e2:
                    continue
                s2 = to_singular(e2)
                if (
                    re.search(rf"\b(?:cada|un|una)\s+{s1}\s+(?:tiene|posee)\s+(?:un\s+unico|una\s+unica|un\s+solo|una\s+sola)\s+{s2}\b", norm_text)
                    or re.search(rf"\b(?:1\s*:\s*1|uno\s+a\s+uno|one\s+to\s+one)\b[^.;]{{0,50}}\b(?:{e1}|{s1})\b[^.;]{{0,30}}\b(?:{e2}|{s2})\b", norm_text)
                ):
                    add_1n_relation(e1, e2, f"Relación 1:1 explícita entre '{e1}' y '{e2}'", cardinality="1:1")
                    continue
                if re.search(rf"\b(?:cada|each)\s+{s2}\s+(?:pertenece\s+a|depende\s+de|belongs\s+to)\s+(?:un|una|a|one)\s+{s1}\b", norm_text):
                    add_1n_relation(e1, e2, f"Relación 1:N direccional: cada '{s2}' pertenece a un '{s1}'")
                    continue
                if re.search(rf"\b(?:un|una|cada|each|one)\s+{s1}\s+(?:tiene|posee|contiene|realiza|agrupa|has|owns|contains)\s+(?:varios|varias|muchos|muchas|multiples|many|several|multiple)\s+{e2}\b", norm_text):
                    add_1n_relation(e1, e2, f"Relación 1:N direccional: un '{s1}' tiene múltiples '{e2}'")
                    continue

        def add_nm_relation(left_table: str, right_table: str, explanation: str) -> None:
            if left_table == right_table:
                return
            pair = tuple(sorted([left_table, right_table]))
            if pair in connected_pairs:
                return
            connected_pairs.add(pair)

            assoc_name = f"{to_singular(left_table)}_{right_table}"
            left_fk = f"{to_singular(left_table)}_id"
            right_fk = f"{to_singular(right_table)}_id"

            if assoc_name not in tables_by_name:
                assoc_cols = [
                    build_column("id", f"Identificador único de relación {assoc_name}", is_pk=True),
                    build_column(
                        left_fk,
                        f"Referencia a {left_table}.id",
                        is_fk=True,
                        fk_target_table=left_table,
                        fk_target_column="id",
                    ),
                    build_column(
                        right_fk,
                        f"Referencia a {right_table}.id",
                        is_fk=True,
                        fk_target_table=right_table,
                        fk_target_column="id",
                    ),
                ]
                # Si involucra piezas o productos, añadir cantidad y precio_aplicado
                if right_table in ("piezas", "productos") or left_table in ("piezas", "productos"):
                    assoc_cols.append(build_column("cantidad", "Cantidad de unidades utilizadas"))
                    assoc_cols.append(build_column("precio_unitario", "Precio unitario aplicado en el momento"))
                else:
                    assoc_cols.append(build_column("fecha_registro", "Fecha de vinculación"))

                tables_by_name[assoc_name] = TableModel(
                    name=assoc_name,
                    description=(
                        f"Tabla asociativa intermedia que resuelve la relación N:M entre "
                        f"'{left_table}' y '{right_table}'."
                    ),
                    is_associative=True,
                    is_historical=False,
                    columns=assoc_cols,
                    indexes=[left_fk, right_fk],
                    tutor_explanation=(
                        f"Tabla Asociativa ('{assoc_name}'): en bases de datos relacionales no se pueden conectar "
                        f"dos tablas N:M directamente sin duplicar datos. Esta tabla intermedia divide la relación N:M "
                        f"en dos relaciones 1:N limpias mediante las claves foráneas '{left_fk}' y '{right_fk}'."
                    ),
                )

            relations.append(
                RelationModel(
                    id=f"rel_{assoc_name}_{left_table}",
                    source_table=assoc_name,
                    source_column=left_fk,
                    target_table=left_table,
                    target_column="id",
                    cardinality="N:M",
                    on_delete="RESTRICT",
                    on_update="CASCADE",
                    via_table=assoc_name,
                    tutor_explanation=(
                        f"{explanation}. Vincula la tabla intermedia '{assoc_name}' con '{left_table}'."
                    ),
                )
            )
            relations.append(
                RelationModel(
                    id=f"rel_{assoc_name}_{right_table}",
                    source_table=assoc_name,
                    source_column=right_fk,
                    target_table=right_table,
                    target_column="id",
                    cardinality="N:M",
                    on_delete="RESTRICT",
                    on_update="CASCADE",
                    via_table=assoc_name,
                    tutor_explanation=(
                        f"{explanation}. Vincula la tabla intermedia '{assoc_name}' con '{right_table}'."
                    ),
                )
            )

        # 1. Evaluar relaciones canónicas de dominio presentes entre las entidades detectadas
        entity_set = set(entities)
        for left_ent, right_ent, card, hint in CANONICAL_DOMAIN_RELATIONS:
            if left_ent in entity_set and right_ent in entity_set:
                # Comprobar si en el texto se pidió explícitamente N:M o 1:N
                if card == "N:M":
                    add_nm_relation(left_ent, right_ent, hint)
                else:
                    add_1n_relation(left_ent, right_ent, hint)

        # 2. Inferir relaciones adicionales únicamente para entidades que quedaron aisladas (sin ninguna conexión)
        adj: Dict[str, Set[str]] = {e: set() for e in entities}
        for r in relations:
            if r.source_table in adj and r.target_table in adj:
                adj[r.source_table].add(r.target_table)
                adj[r.target_table].add(r.source_table)
            elif r.via_table:
                # Conectar tablas que comparten la misma tabla asociativa
                for r2 in relations:
                    if r2.via_table == r.via_table and r2.target_table != r.target_table:
                        if r.target_table in adj and r2.target_table in adj:
                            adj[r.target_table].add(r2.target_table)
                            adj[r2.target_table].add(r.target_table)

        def are_connected_in_graph(start: str, goal: str) -> bool:
            seen: Set[str] = {start}
            queue: List[str] = [start]
            while queue:
                curr = queue.pop(0)
                if curr == goal:
                    return True
                for nxt in adj.get(curr, set()):
                    if nxt not in seen:
                        seen.add(nxt)
                        queue.append(nxt)
            return False

        for i in range(len(entities) - 1):
            e1 = entities[i]
            e2 = entities[i + 1]
            if are_connected_in_graph(e1, e2):
                continue

            s1, s2 = to_singular(e1), to_singular(e2)
            between_match = re.search(
                rf"\b(?:{e1}|{s1})\b([^.;]{{0,120}})\b(?:{e2}|{s2})\b", norm_text
            )
            between_text = between_match.group(1) if between_match else ""

            if re.search(r"\b(?:utilizan|usan|incluyen|contienen|relacionan|muchos\s+a\s+muchos|distintas|multiples)\b", between_text) and re.search(r"\b(?:en\s+cada|varios|muchos)\b", norm_text):
                add_nm_relation(
                    e1,
                    e2,
                    f"Relación muchos-a-muchos inferida entre '{e1}' y '{e2}'",
                )
            else:
                add_1n_relation(
                    e1,
                    e2,
                    f"Relación jerárquica 1:N inferida donde '{e1}' agrupa múltiples registros de '{e2}'",
                )
            adj[e1].add(e2)
            adj[e2].add(e1)

    def _layout_tables_cleanly(self, tables: List[TableModel]) -> None:
        """Organiza las coordenadas (position_x, position_y) en una retícula clara sin solapamientos."""
        cols_per_row = 3 if len(tables) > 4 else 2
        x_gap = 324.0
        y_gap = 288.0
        for idx, tbl in enumerate(tables):
            col_idx = idx % cols_per_row
            row_idx = idx // cols_per_row
            tbl.position_x = 20.0 + col_idx * x_gap
            tbl.position_y = 20.0 + row_idx * y_gap

    # ==========================================================================
    # MODO 1C: ENUNCIADO NARRATIVO ACADÉMICO ("De cada ENTIDAD se guarda...")
    # ==========================================================================

    def _is_academic_narrative_spec(self, raw_text: str) -> bool:
        """Detecta enunciados descriptivos académicos con al menos 2 bloques 'De cada <ENTIDAD> se guarda/anota/registra...'."""
        norm = strip_accents(raw_text.lower())
        clauses = re.findall(
            r"\b(?:de\s+cada|por\s+cada|for\s+each)\s+[a-z][a-z0-9_]{2,24}\s+(?:se\s+)?(?:guarda|guardan|almacena|almacenan|registra|registran|anota|anotan|recoge|recogen|conoce|conocen|stores?|saves?|records?)\b",
            norm,
        )
        return len(clauses) >= 2

    def _normalize_narrative_attr_phrase(self, raw_item: str, entity_sing: str) -> Optional[Tuple[str, Optional[str], bool]]:
        """
        Convierte una frase de atributo en prosa (ej. 'su número de profesor', 'tipo (coche o moto)',
        'todos sus teléfonos de contacto, que pueden ser varios') en:
        (col_name, check_constraint, is_multivalued)
        """
        text = raw_item.strip().strip(".;:")
        if not text:
            return None
        norm = strip_accents(text.lower())

        # Detectar marcador multivaluado ("que pueden ser varios", "pueden ser multiples", "varios telefonos")
        is_multivalued = bool(
            re.search(r"\b(?:que\s+pueden?\s+ser\s+(?:varios|varias|multiples)|pueden?\s+tener\s+varios|multiples|varios\s+[a-z]+)\b", norm)
            or norm.startswith("todos sus ")
            or norm.startswith("todas sus ")
        )
        # Limpiar cláusula relativa explicativa (", que pueden ser varios", "para obtenerlo", "de contacto")
        norm_clean = re.split(r",\s*que\s+", norm)[0]
        norm_clean = re.sub(r"\b(?:para\s+[a-z]+|de\s+contacto)\b", "", norm_clean).strip()

        # Extraer enum entre paréntesis: "tipo (coche o moto)" -> CHECK (tipo IN ('coche', 'moto'))
        check_expr: Optional[str] = None
        m_paren = re.search(r"\(([^()]{2,80})\)", norm_clean)
        enum_vals: List[str] = []
        if m_paren:
            inner = m_paren.group(1).strip()
            # Solo tratar como enum si contiene " o " / "," y no son meros ejemplos con "..."
            if "..." not in inner and "…" not in raw_item:
                parts = re.split(r"\s*(?:,|/|\bo\b|\by\b|\bor\b)\s*", inner)
                cleaned_parts = [p.strip(" '\".") for p in parts if p.strip(" '\".") and len(p.strip(" '\".")) <= 24]
                if len(cleaned_parts) >= 2:
                    enum_vals = cleaned_parts
            norm_clean = re.sub(r"\([^()]*\)", "", norm_clean).strip()

        # Limpiar determinantes / posesivos al inicio
        norm_clean = re.sub(
            r"^(?:todos\s+sus|todas\s+sus|su|sus|un|una|unos|unas|el|la|los|las|algun|alguna)\s+",
            "",
            norm_clean,
        ).strip()
        if not norm_clean:
            return None

        # Mapeos semánticos limpios para frases compuestas en español/inglés
        phrase_map = {
            "correo electronico": "email",
            "correo": "email",
            "e-mail": "email",
            "fecha de nacimiento": "fecha_nacimiento",
            "fecha nacimiento": "fecha_nacimiento",
            "fecha de alta": "fecha_alta",
            "fecha alta": "fecha_alta",
            "fecha de baja": "fecha_baja",
            "fecha de registro": "fecha_registro",
            "fecha de inicio": "fecha_inicio",
            "fecha de fin": "fecha_fin",
            "edad minima": "edad_minima",
            "codigo postal": "codigo_postal",
            "numero de telefono": "telefono",
            "telefonos": "telefono",
            "telefono": "telefono",
            "direccion": "direccion",
            "localidad": "localidad",
            "ciudad": "ciudad",
            "descripcion": "descripcion",
            "apellidos": "apellidos",
            "apellido": "apellidos",
            "nombre": "nombre",
            "dni": "dni",
            "nif": "nif",
            "cif": "cif",
            "codigo": "codigo",
            "matricula": "matricula",
            "marca": "marca",
            "modelo": "modelo",
            "tipo": "tipo",
            "fecha": "fecha",
            "precio": "precio",
            "importe": "importe",
        }
        col_name: Optional[str] = phrase_map.get(norm_clean)
        if not col_name:
            m_num = re.match(r"^numero\s+de\s+([a-z][a-z0-9_]*)$", norm_clean)
            m_cod = re.match(r"^codigo\s+de\s+([a-z][a-z0-9_]*)$", norm_clean)
            if m_num:
                col_name = f"num_{to_singular(m_num.group(1))}"
            elif m_cod:
                col_name = f"cod_{to_singular(m_cod.group(1))}"
            else:
                # Limpiar preposición "de" intermedia para nombres compuestos cortos
                tokens = [t for t in re.findall(r"[a-z0-9]+", norm_clean) if t not in ("de", "del", "la", "el", "en")]
                if not tokens:
                    return None
                col_name = "_".join(tokens[:3])
                if is_multivalued:
                    col_name = to_singular(col_name)

        if enum_vals:
            vals_sql = ", ".join(f"'{v}'" for v in enum_vals)
            check_expr = f"{col_name} IN ({vals_sql})"
        return col_name, check_expr, is_multivalued

    def _build_narrative_column(
        self,
        col_name: str,
        entity_name: str,
        is_pk: bool = False,
        check_expr: Optional[str] = None,
    ) -> ColumnModel:
        c = col_name.lower()
        data_type = "VARCHAR"
        length: Optional[int] = 100
        nullable = False
        is_unique = False
        auto_inc = False
        final_check = check_expr

        if c == "codigo" or c.startswith("cod_"):
            data_type, length = "VARCHAR", 10
        elif c.startswith("num_") or c == "id":
            data_type, length = "INTEGER", None
            auto_inc = is_pk and c == "id"
        elif c in ("dni", "nif", "cif"):
            data_type, length, is_unique = "VARCHAR", 15, (not is_pk)
        elif c == "matricula":
            data_type, length, is_unique = "VARCHAR", 15, (not is_pk)
        elif c == "email":
            data_type, length, nullable, is_unique = "VARCHAR", 120, True, True
        elif c == "telefono":
            data_type, length = "VARCHAR", 20
        elif c == "nombre":
            data_type, length = "VARCHAR", 80
        elif c == "apellidos":
            data_type, length = "VARCHAR", 100
        elif c == "direccion":
            data_type, length = "VARCHAR", 150
        elif c in ("localidad", "ciudad"):
            data_type, length = "VARCHAR", 80
        elif c in ("marca", "modelo"):
            data_type, length = "VARCHAR", 50
        elif c == "tipo":
            data_type, length = "VARCHAR", 20
        elif c == "descripcion":
            data_type, length = "VARCHAR", 150
        elif c.startswith("fecha"):
            data_type, length = "DATE", None
        elif c in ("precio", "importe", "coste", "costo", "total", "tarifa"):
            data_type, length = "DECIMAL(8,2)", None
            if not final_check:
                final_check = f"{col_name} >= 0"
        elif "edad" in c:
            data_type, length = "INTEGER", None
            if not final_check:
                final_check = f"{col_name} >= 14" if "minima" in c else f"{col_name} >= 0"
        else:
            sem = infer_column_type(col_name)
            data_type = str(sem["data_type"])
            length = sem["length"]  # type: ignore[assignment]
            nullable = bool(sem["nullable"]) and not is_pk
            is_unique = bool(sem["is_unique"]) and not is_pk

        if is_pk:
            nullable = False
            is_unique = False

        return ColumnModel(
            name=col_name,
            data_type=data_type,
            length=length,
            nullable=nullable,
            is_pk=is_pk,
            is_unique=is_unique,
            auto_increment=auto_inc,
            check_constraint=final_check,
            description=f"Atributo '{col_name}' de '{entity_name}' extraído del enunciado.",
            tutor_explanation=(
                f"Clave primaria natural '{col_name}' de '{entity_name}'."
                if is_pk
                else f"Columna '{col_name}' ({data_type}{f'({length})' if length else ''}) definida en el enunciado."
            ),
        )

    def _split_attr_list_smart(self, segment: str) -> List[str]:
        """Divide listas de atributos en español respetando paréntesis y cláusulas ', que pueden ser varios'."""
        # Proteger ", que ..." para que no se parta en dos atributos separados
        protected = re.sub(r",\s*(que\s+pueden?\s+ser\s+[^.;]+)", r" __RELCLAUSE__ \1", segment, flags=re.IGNORECASE)
        raw_parts: List[str] = []
        buf: List[str] = []
        depth = 0
        for ch in protected:
            if ch == "(":
                depth += 1
                buf.append(ch)
            elif ch == ")":
                depth = max(0, depth - 1)
                buf.append(ch)
            elif ch == "," and depth == 0:
                part = "".join(buf).strip()
                if part:
                    raw_parts.append(part)
                buf = []
            else:
                buf.append(ch)
        tail = "".join(buf).strip()
        if tail:
            raw_parts.append(tail)

        # Dividir " y " / " e " fuera de paréntesis dentro de cada fragmento
        final_parts: List[str] = []
        for p in raw_parts:
            p_restored = p.replace(" __RELCLAUSE__ ", ", ")
            if "(" not in p_restored:
                sub = re.split(r"\s+(?:y|e|and)\s+", p_restored, flags=re.IGNORECASE)
                final_parts.extend([s.strip() for s in sub if s.strip()])
            else:
                # Dividir solo si " y " está fuera de paréntesis
                sub_buf: List[str] = []
                d = 0
                i = 0
                while i < len(p_restored):
                    ch = p_restored[i]
                    if ch == "(":
                        d += 1
                        sub_buf.append(ch)
                        i += 1
                    elif ch == ")":
                        d = max(0, d - 1)
                        sub_buf.append(ch)
                        i += 1
                    elif d == 0 and re.match(r"\s+(?:y|e|and)\s+", p_restored[i:], flags=re.IGNORECASE):
                        m_conj = re.match(r"\s+(?:y|e|and)\s+", p_restored[i:], flags=re.IGNORECASE)
                        piece = "".join(sub_buf).strip()
                        if piece:
                            final_parts.append(piece)
                        sub_buf = []
                        i += len(m_conj.group(0))  # type: ignore[union-attr]
                    else:
                        sub_buf.append(ch)
                        i += 1
                last_piece = "".join(sub_buf).strip()
                if last_piece:
                    final_parts.append(last_piece)
        return final_parts

    def _make_fk_col_name(self, parent_table: str, parent_pk: str, role_override: Optional[str] = None) -> str:
        target_label = role_override or to_singular(parent_table)
        if parent_pk == "id":
            return f"{target_label}_id"
        if parent_pk == "codigo":
            return f"cod_{target_label}"
        if parent_pk.startswith("num_"):
            return f"num_{target_label}"
        if parent_pk.startswith("cod_"):
            return f"cod_{target_label}"
        if parent_pk in ("dni", "nif", "cif", "matricula", "isbn"):
            return f"{parent_pk}_{target_label}"
        return f"{parent_pk}_{target_label}"

    def _parse_academic_narrative_spec(
        self,
        raw_text: str,
        db_name: Optional[str] = None,
        dialect: str = "sqlite",
        strict_mode: bool = False,
        preserve_db_name: bool = False,
        natural_pk: bool = False,
    ) -> MasterSchemaContract:
        norm_text = strip_accents(raw_text.lower())

        inferred_db_name, inferred_title = self._infer_project_identity(raw_text, norm_text, db_name)
        if preserve_db_name and db_name and to_snake_case(db_name):
            inferred_db_name = to_snake_case(db_name)
            inferred_title = inferred_db_name.replace("_", " ").title()

        sentences = [s.strip() for s in re.split(r"(?<=[.!?;])\s+|\n+", raw_text) if s.strip()]

        # 1. Extraer entidades y sus atributos explícitos desde cláusulas "De cada <ENTIDAD> se guarda/anota..."
        entities_ordered: List[str] = []
        entity_attrs: Dict[str, List[Tuple[str, Optional[str]]]] = {}
        multivalued_by_entity: Dict[str, List[Tuple[str, str]]] = {}

        clause_pat = re.compile(
            r"\b(?:de\s+cada|por\s+cada|for\s+each)\s+([a-zA-ZáéíóúÁÉÍÓÚñÑ_][a-zA-ZáéíóúÁÉÍÓÚñÑ0-9_]{2,24})\s+(?:se\s+)?(?:guarda|guardan|almacena|almacenan|registra|registran|anota|anotan|recoge|recogen|conoce|conocen|stores?|saves?|records?)\s+([^.;]+)",
            flags=re.IGNORECASE,
        )
        for sent in sentences:
            for m in clause_pat.finditer(sent):
                ent_sing = to_singular(m.group(1))
                if not ent_sing or ent_sing in self.STOPWORDS_ENTITIES:
                    continue
                if ent_sing not in entities_ordered:
                    entities_ordered.append(ent_sing)
                    entity_attrs[ent_sing] = []
                    multivalued_by_entity[ent_sing] = []
                attr_segment = m.group(2).strip()
                for raw_item in self._split_attr_list_smart(attr_segment):
                    parsed = self._normalize_narrative_attr_phrase(raw_item, ent_sing)
                    if not parsed:
                        continue
                    col_name, chk_expr, is_mv = parsed
                    if is_mv:
                        plural_lbl = to_plural(col_name)
                        if (col_name, plural_lbl) not in multivalued_by_entity[ent_sing]:
                            multivalued_by_entity[ent_sing].append((col_name, plural_lbl))
                    else:
                        if not any(existing_c == col_name for existing_c, _ in entity_attrs[ent_sing]):
                            entity_attrs[ent_sing].append((col_name, chk_expr))

        # 2. Detectar relaciones N:M nombradas (ej. "Los alumnos se matriculan de PERMISOS ... De cada matrícula...")
        nm_triples: List[Tuple[str, str, str, str, str, str]] = []
        # (assoc_ent, left_ent, right_ent, left_card, right_card, verb)
        for sent in sentences:
            sn = strip_accents(sent.lower())
            # Buscar "los <A> se <verbo> de/en <B>"
            m_nm = re.search(
                r"\b(?:los|las)\s+([a-z]{3,24})\s+se\s+([a-z]{4,24})\s+(?:de|en|a|con)\s+([a-z]{3,24})\b",
                sn,
            )
            if not m_nm:
                continue
            left_ent = to_singular(m_nm.group(1))
            verb_word = m_nm.group(2)
            right_ent = to_singular(m_nm.group(3))
            if left_ent not in entities_ordered or right_ent not in entities_ordered or left_ent == right_ent:
                continue
            # Verificar que la oración indica cardinalidad N:M ("uno o varios" y "muchos ... o ninguno" / "varios")
            is_nm_sentence = bool(
                re.search(r"\b(?:uno\s+o\s+varios|una\s+o\s+varias|varios|varias|muchos|muchas)\b", sn)
                and re.search(r"\b(?:muchos|muchas|varios|varias|ninguno|ninguna|n\s*:\s*m|m\s*:\s*n)\b", sn)
            )
            if not is_nm_sentence:
                continue
            # Buscar si alguna entidad ya declarada coincide con la raíz del verbo (ej. matriculan -> matricula)
            verb_root = verb_word[:6]
            assoc_ent = next(
                (e for e in entities_ordered if e not in (left_ent, right_ent) and e.startswith(verb_root[:5])),
                f"{left_ent}_{right_ent}",
            )
            left_card = "(1,N)" if re.search(rf"\b(?:un|una)\s+{left_ent}\b[^.;]{{0,45}}\b(?:uno\s+o\s+varios|una\s+o\s+varias)\b", sn) else "(0,N)"
            right_card = "(0,N)" if re.search(r"\b(?:o\s+ningun[oa]|puede\s+no\s+tener|cero\s+o)\b", sn) else "(1,N)"
            verb_label = assoc_ent.replace("_", " ").capitalize()
            if assoc_ent == "matricula":
                verb_label = "Matrícula"
            nm_triples.append((assoc_ent, left_ent, right_ent, left_card, right_card, verb_label))

        assoc_entity_names = {t[0] for t in nm_triples}

        # 3. Construir tablas base con PK Natural (Académico) o PK Subrogada ('id')
        tables_by_name: Dict[str, TableModel] = {}
        pk_col_by_table: Dict[str, ColumnModel] = {}

        natural_pk_priority = ("codigo", "matricula", "dni", "nif", "cif", "isbn")
        for ent in entities_ordered:
            is_assoc = ent in assoc_entity_names
            raw_cols = entity_attrs.get(ent, [])
            cols: List[ColumnModel] = []
            pk_list: List[str] = []

            if is_assoc:
                # Las FKs y PK compuesta de la tabla asociativa se inyectan en el paso 4
                if not natural_pk:
                    id_col = build_column("id", f"Identificador único de {ent}", is_pk=True)
                    cols.append(id_col)
                    pk_list.append("id")
                for c_name, chk in raw_cols:
                    cols.append(self._build_narrative_column(c_name, ent, is_pk=False, check_expr=chk))
            else:
                chosen_pk_name: Optional[str] = None
                if natural_pk and raw_cols:
                    # Buscar primera columna identificadora natural (codigo, num_*, cod_*, matricula, dni...)
                    for c_name, _ in raw_cols:
                        if c_name in natural_pk_priority or c_name.startswith(("num_", "cod_", "id_")):
                            chosen_pk_name = c_name
                            break
                    if not chosen_pk_name:
                        chosen_pk_name = raw_cols[0][0]
                if not chosen_pk_name:
                    id_col = build_column("id", f"Identificador único de {ent}", is_pk=True)
                    cols.append(id_col)
                    pk_list.append("id")
                    pk_col_by_table[ent] = id_col

                for c_name, chk in raw_cols:
                    is_this_pk = c_name == chosen_pk_name
                    col_obj = self._build_narrative_column(c_name, ent, is_pk=is_this_pk, check_expr=chk)
                    cols.append(col_obj)
                    if is_this_pk:
                        pk_list.append(c_name)
                        pk_col_by_table[ent] = col_obj

            tables_by_name[ent] = TableModel(
                name=ent,
                description=f"Tabla '{ent}' generada a partir del enunciado descriptivo.",
                is_associative=is_assoc,
                is_historical=ent in HISTORICAL_KEYWORDS or to_plural(ent) in HISTORICAL_KEYWORDS,
                primary_key=pk_list,
                columns=cols,
                indexes=[],
                tutor_explanation=(
                    f"Tabla asociativa '{ent}' que materializa la relación N:M con sus atributos propios."
                    if is_assoc
                    else f"Entidad '{ent}' con {len(cols)} atributos extraídos exactamente del enunciado."
                ),
            )

        relations: List[RelationModel] = []
        connected_pairs: Set[Tuple[str, str]] = set()

        def inject_fk(
            child_tbl_name: str,
            parent_tbl_name: str,
            nullable: bool = False,
            is_pk_part: bool = False,
            on_delete: str = "RESTRICT",
            cardinality: str = "1:N",
            verb: Optional[str] = None,
            src_card: Optional[str] = None,
            tgt_card: Optional[str] = None,
            role_override: Optional[str] = None,
            src_role: Optional[str] = None,
            tgt_role: Optional[str] = None,
            via_table: Optional[str] = None,
        ) -> None:
            child_tbl = tables_by_name[child_tbl_name]
            parent_pk = pk_col_by_table.get(parent_tbl_name)
            pk_name = parent_pk.name if parent_pk else "id"
            pk_type = parent_pk.data_type if parent_pk else "INTEGER"
            pk_len = parent_pk.length if parent_pk else None

            fk_name = self._make_fk_col_name(parent_tbl_name, pk_name, role_override=role_override)
            if not any(c.name == fk_name for c in child_tbl.columns):
                fk_col = ColumnModel(
                    name=fk_name,
                    data_type=pk_type,
                    length=pk_len,
                    nullable=nullable and not is_pk_part,
                    is_pk=is_pk_part,
                    is_fk=True,
                    fk_target_table=parent_tbl_name,
                    fk_target_column=pk_name,
                    description=f"Clave foránea hacia {parent_tbl_name}.{pk_name}",
                    tutor_explanation=f"Clave foránea '{fk_name}' que referencia a '{parent_tbl_name}.{pk_name}'.",
                )
                if is_pk_part:
                    # Insertar al principio con el resto de la PK compuesta
                    pk_pos = sum(1 for c in child_tbl.columns if c.is_pk)
                    child_tbl.columns.insert(pk_pos, fk_col)
                    if fk_name not in child_tbl.primary_key:
                        child_tbl.primary_key.append(fk_name)
                else:
                    child_tbl.columns.append(fk_col)

            relations.append(
                RelationModel(
                    id=f"rel_{child_tbl_name}_{fk_name}_{parent_tbl_name}",
                    source_table=child_tbl_name,
                    source_column=fk_name,
                    target_table=parent_tbl_name,
                    target_column=pk_name,
                    cardinality=cardinality,  # type: ignore[arg-type]
                    on_delete=on_delete,  # type: ignore[arg-type]
                    on_update="CASCADE",
                    via_table=via_table,
                    verb=verb,
                    source_cardinality=src_card,
                    target_cardinality=tgt_card,
                    source_role=src_role,
                    target_role=tgt_role,
                    tutor_explanation=(
                        f"Relación '{verb or cardinality}': '{child_tbl_name}.{fk_name}' referencia a "
                        f"'{parent_tbl_name}.{pk_name}' (ON DELETE {on_delete})."
                    ),
                )
            )

        # 4. Inyectar relaciones N:M nombradas
        for assoc_ent, left_ent, right_ent, left_card, right_card, verb_label in nm_triples:
            if assoc_ent not in tables_by_name:
                tables_by_name[assoc_ent] = TableModel(
                    name=assoc_ent,
                    description=f"Tabla asociativa N:M entre '{left_ent}' y '{right_ent}'.",
                    is_associative=True,
                    primary_key=[],
                    columns=[],
                    indexes=[],
                )
            inject_fk(
                assoc_ent,
                left_ent,
                nullable=False,
                is_pk_part=natural_pk,
                on_delete="CASCADE",
                cardinality="1:N",
                verb=verb_label,
                src_card="(1,1)",
                tgt_card=left_card,
                via_table=assoc_ent,
            )
            inject_fk(
                assoc_ent,
                right_ent,
                nullable=False,
                is_pk_part=natural_pk,
                on_delete="RESTRICT",
                cardinality="1:N",
                verb=verb_label,
                src_card="(1,1)",
                tgt_card=right_card,
                via_table=assoc_ent,
            )
            connected_pairs.add(tuple(sorted([left_ent, right_ent])))

        # 5. Inyectar relaciones reflexivas generales ("tienen asignado un <rol>, que es otro <ENTIDAD>" / "es <rol> de otros <ENTIDAD>")
        reflexive_done: Set[str] = set()
        for ent in entities_ordered:
            if ent in assoc_entity_names or ent in reflexive_done:
                continue
            pl = to_plural(ent)
            for sent in sentences:
                sn = strip_accents(sent.lower())
                if not re.search(rf"\b(?:{ent}|{pl})\b", sn):
                    continue
                m_ref = re.search(
                    rf"\b(?:un|una)\s+([a-z]{{3,20}}),?\s+que\s+es\s+otr[oa]\s+{ent}\b",
                    sn,
                )
                if not m_ref:
                    m_ref = re.search(
                        rf"\b(?:un|una)\s+{ent}\s+es\s+([a-z]{{3,20}})\s+de\s+otr[oa]s?\s+(?:{pl}|{ent})\b",
                        sn,
                    )
                if not m_ref:
                    continue
                role_word = to_singular(m_ref.group(1))
                verb_ref = "Mentoriza" if role_word == "mentor" else role_word.capitalize()
                src_role_lbl = f"{role_word}izado" if role_word == "mentor" else f"sub_{role_word}"
                inject_fk(
                    ent,
                    ent,
                    nullable=True,
                    is_pk_part=False,
                    on_delete="SET NULL",
                    cardinality="1:N",
                    verb=verb_ref,
                    src_card="(0,1)",
                    tgt_card="(0,N)",
                    role_override=role_word,
                    src_role=src_role_lbl,
                    tgt_role=role_word,
                )
                reflexive_done.add(ent)
                break

        # 6. Inyectar relaciones 1:N direccionales oración por oración con verbos y cardinalidades reales
        verb_map = {
            "trabaja": "Trabaja",
            "trabajan": "Trabaja",
            "pertenece": "Pertenece",
            "pertenecen": "Pertenece",
            "inscribe": "Inscribe",
            "inscriben": "Inscribe",
            "imparte": "Imparte",
            "imparten": "Imparte",
            "gestiona": "Gestiona",
            "asigna": "Asigna",
            "tiene": "Tiene",
            "posee": "Posee",
            "atiende": "Atiende",
            "realiza": "Realiza",
            "vende": "Vende",
            "compra": "Compra",
            "envia": "Envía",
        }
        non_assoc_entities = [e for e in entities_ordered if e not in assoc_entity_names]
        for sent in sentences:
            sn = strip_accents(sent.lower())
            # Saltar oraciones de definición de atributos "De cada X se guarda..."
            if re.match(r"^(?:de\s+cada|por\s+cada|for\s+each)\s+[a-z]+\s+(?:se\s+)?(?:guarda|almacena|registra|anota)", sn):
                continue
            present = [e for e in non_assoc_entities if re.search(rf"\b(?:{e}|{to_plural(e)})\b", sn)]
            if len(present) < 2:
                continue
            for e1 in present:
                for e2 in present:
                    if e1 == e2:
                        continue
                    pair = tuple(sorted([e1, e2]))
                    if pair in connected_pairs:
                        continue
                    p1, p2 = to_plural(e1), to_plural(e2)
                    # Patrón fuerte: "cada <child> [se] <verbo> en/a una sola <parent>" -> parent=e2, child=e1
                    m_child_to_parent = re.search(
                        rf"\bcada\s+{e1}\s+(?:se\s+)?([a-z]{{3,20}})\s+(?:en|a|de)\s+(?:un|una)\s+(?:sol[oa]|unic[oa])\s+{e2}\b",
                        sn,
                    )
                    if m_child_to_parent:
                        raw_v = m_child_to_parent.group(1)
                        verb_lbl = verb_map.get(raw_v, raw_v.capitalize())
                        # Determinar cardinalidad en el lado padre (e2)
                        tgt_card = "(1,N)"
                        if re.search(r"\b(?:puede\s+no\s+tener|todavia\s+ningun|cero\s+o|o\s+ningun[oa])\b", sn):
                            tgt_card = "(0,N)"
                        elif re.search(r"\b(?:uno\s+o\s+varios|una\s+o\s+varias|al\s+menos\s+un)\b", sn):
                            tgt_card = "(1,N)"
                        src_card = "(1,1)"
                        inject_fk(
                            e1,
                            e2,
                            nullable=False,
                            is_pk_part=False,
                            on_delete="RESTRICT",
                            cardinality="1:N",
                            verb=verb_lbl,
                            src_card=src_card,
                            tgt_card=tgt_card,
                        )
                        connected_pairs.add(pair)
                        continue
                    # Patrón alternativo: "cada <parent> tiene uno o varios <child>"
                    m_parent_to_child = re.search(
                        rf"\bcada\s+{e2}\s+(?:tiene|posee|contiene)\s+(?:uno\s+o\s+varios|una\s+o\s+varias|varios|varias|muchos|muchas)\s+(?:{p1}|{e1})\b",
                        sn,
                    )
                    if m_parent_to_child:
                        tgt_card = "(0,N)" if re.search(r"\b(?:puede\s+no\s+tener|o\s+ningun[oa])\b", sn) else "(1,N)"
                        inject_fk(
                            e1,
                            e2,
                            nullable=False,
                            is_pk_part=False,
                            on_delete="RESTRICT",
                            cardinality="1:N",
                            verb="Pertenece",
                            src_card="(1,1)",
                            tgt_card=tgt_card,
                        )
                        connected_pairs.add(pair)

        # 7. Crear tablas normalizadas 1FN para atributos multivaluados (ej. telefono_alumno)
        for owner_ent, mv_list in multivalued_by_entity.items():
            for attr_sing, attr_plural in mv_list:
                mv_table_name = f"{attr_sing}_{owner_ent}"
                if mv_table_name in tables_by_name:
                    continue
                val_col = self._build_narrative_column(attr_sing, mv_table_name, is_pk=True)
                tables_by_name[mv_table_name] = TableModel(
                    name=mv_table_name,
                    description=f"Tabla normalizada 1FN para el atributo multivaluado '{attr_plural}' de '{owner_ent}'.",
                    is_associative=False,
                    is_multivalued_table=True,
                    multivalued_owner_table=owner_ent,
                    multivalued_attr_label=attr_plural,
                    primary_key=[attr_sing],
                    columns=[val_col],
                    indexes=[],
                    tutor_explanation=(
                        f"Tabla normalizada en 1FN ('{mv_table_name}'): almacena múltiples valores de '{attr_sing}' "
                        f"por cada '{owner_ent}' sin repetir columnas."
                    ),
                )
                inject_fk(
                    mv_table_name,
                    owner_ent,
                    nullable=False,
                    is_pk_part=True,
                    on_delete="CASCADE",
                    cardinality="1:N",
                    verb=attr_plural.capitalize(),
                    src_card="(1,1)",
                    tgt_card="(0,N)",
                )
                # Ordenar PK compuesta como [fk_owner, attr_sing]
                mv_tbl = tables_by_name[mv_table_name]
                fk_c = next((c for c in mv_tbl.columns if c.is_fk), None)
                if fk_c:
                    mv_tbl.columns = [fk_c] + [c for c in mv_tbl.columns if c.name != fk_c.name]
                    mv_tbl.primary_key = [fk_c.name, attr_sing]

        ordered_tables = list(tables_by_name.values())
        self._layout_tables_cleanly(ordered_tables)

        return MasterSchemaContract(
            db_name=inferred_db_name,
            title=inferred_title,
            description=raw_text[:280] + ("..." if len(raw_text) > 280 else ""),
            source_prompt=raw_text,
            dialect=dialect,  # type: ignore[arg-type]
            is_deployed=False,
            version=1,
            updated_at=datetime.now().isoformat(timespec="seconds"),
            tables=ordered_tables,
            relations=relations,
            audit_alerts=[],
            tutor_metadata={
                "parser_mode": "academic_narrative_natural_pk" if natural_pk else "academic_narrative",
                "nlp_summary": (
                    f"Modo Enunciado Académico ({'PK Natural' if natural_pk else 'PK Subrogada'}): "
                    f"se extrajeron {len(ordered_tables)} tablas ({', '.join(t.name for t in ordered_tables)}) "
                    f"y {len(relations)} relaciones con cardinalidades, verbos y 1FN."
                ),
                "detected_entities": [t.name for t in ordered_tables],
            },
        )

    # ==========================================================================
    # MODO 1A (PRIORITARIO): NOTACIÓN RELACIONAL COMPACTA — TABLA(col1 PK, ...)
    # ==========================================================================

    def _is_compact_relational_spec(self, raw_text: str) -> bool:
        """Detecta notación relacional compacta tipo libro de texto: SOCIO(num_socio PK, dni CHAR(9) UNIQUE, nombre VARCHAR(30))."""
        if re.search(r"(?:^|[\n.;:•\-]\s*)(?:\*\*)?(?:Tabla|Table)\s+[A-Za-z_]", raw_text, flags=re.IGNORECASE):
            return False
        if re.search(r"\bCREATE\s+TABLE\b", raw_text, flags=re.IGNORECASE):
            return False
        matches = 0
        for line in raw_text.splitlines():
            clean = line.strip().rstrip(";")
            m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*\((.+)\)$", clean)
            if not m:
                continue
            body = m.group(2)
            if "," in body and re.search(
                r"\b(?:PK|FK|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|NOT\s+NULL|REFERENCES|INT|INTEGER|SMALLINT|BIGINT|VARCHAR|CHAR|DECIMAL|NUMERIC|DATE|TIME|DATETIME|BOOLEAN|TEXT|FLOAT)\b",
                body,
                flags=re.IGNORECASE,
            ):
                matches += 1
        return matches >= 1

    def _split_top_level_commas(self, text: str) -> List[str]:
        parts: List[str] = []
        buf: List[str] = []
        depth = 0
        in_quote = False
        quote_ch = ""
        for ch in text:
            if in_quote:
                buf.append(ch)
                if ch == quote_ch:
                    in_quote = False
                continue
            if ch in ("'", '"'):
                in_quote = True
                quote_ch = ch
                buf.append(ch)
            elif ch == "(":
                depth += 1
                buf.append(ch)
            elif ch == ")":
                depth = max(0, depth - 1)
                buf.append(ch)
            elif ch == "," and depth == 0:
                part = "".join(buf).strip()
                if part:
                    parts.append(part)
                buf = []
            else:
                buf.append(ch)
        tail = "".join(buf).strip()
        if tail:
            parts.append(tail)
        return parts

    def _parse_compact_relational_spec(
        self,
        raw_text: str,
        db_name: Optional[str] = None,
        dialect: str = "sqlite",
        preserve_db_name: bool = False,
    ) -> MasterSchemaContract:
        inferred_raw = self._extract_explicit_db_raw(raw_text)
        inferred_db = to_snake_case(inferred_raw) if inferred_raw else None
        ddl_ident: Optional[str] = None
        if preserve_db_name and db_name and to_snake_case(db_name):
            final_db_name = to_snake_case(db_name)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", db_name.strip()):
                ddl_ident = db_name.strip()
        elif inferred_db:
            final_db_name = inferred_db
            ddl_ident = inferred_raw
        elif db_name and to_snake_case(db_name) not in ("proyecto_chemysql", "proyecto_sgbd", "nuevo_proyecto"):
            final_db_name = to_snake_case(db_name)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", db_name.strip()):
                ddl_ident = db_name.strip()
        else:
            final_db_name = to_snake_case(db_name or "esquema_relacional")
        final_title = ddl_ident if (ddl_ident and "_" not in ddl_ident) else f"Base de Datos {final_db_name.replace('_', ' ').title()}"

        tables: List[TableModel] = []
        raw_relations_pending: List[Tuple[str, str, str, str, str]] = []
        table_names_ci: Dict[str, str] = {}

        for line in raw_text.splitlines():
            clean = line.strip().rstrip(";")
            m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*\((.+)\)$", clean)
            if not m:
                continue
            t_name = m.group(1).strip()
            body = m.group(2).strip()
            table_names_ci[t_name.lower()] = t_name
            table_names_ci[to_singular(t_name).lower()] = t_name
            table_names_ci[to_plural(t_name).lower()] = t_name

            cols: List[ColumnModel] = []
            composite_pk: List[str] = []
            for item in self._split_top_level_commas(body):
                m_tpk = re.match(r"^(?:PRIMARY\s+KEY|PK)\s*\(([^)]+)\)$", item, flags=re.IGNORECASE)
                if m_tpk:
                    composite_pk = [c.strip().strip("`'\"") for c in m_tpk.group(1).split(",") if c.strip()]
                    continue
                m_col = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)(?:\s+(.*))?$", item)
                if not m_col:
                    continue
                col_name = m_col.group(1).strip()
                spec_rest = (m_col.group(2) or "").strip()
                spec_norm = re.sub(r"\bPK\b", "PRIMARY KEY", spec_rest, flags=re.IGNORECASE)
                spec_norm = re.sub(
                    r"\bFK\s*(?:->|→)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\))?",
                    lambda mm: f"FOREIGN KEY REFERENCES {mm.group(1)}({mm.group(2) or 'id'})",
                    spec_norm,
                    flags=re.IGNORECASE,
                )
                col_model, fk_info = self._parse_structured_column(col_name, spec_norm, t_name)
                cols.append(col_model)
                if fk_info:
                    raw_relations_pending.append((t_name, col_name, fk_info[0], fk_info[1], fk_info[2]))

            pk_list: List[str] = []
            if composite_pk:
                pk_set = {c.lower() for c in composite_pk}
                for c in cols:
                    if c.name.lower() in pk_set:
                        c.is_pk = True
                        c.nullable = False
                        pk_list.append(c.name)
            else:
                pk_list = [c.name for c in cols if c.is_pk]

            tables.append(
                TableModel(
                    name=t_name,
                    description=f"Tabla {t_name} definida en notación relacional compacta.",
                    is_associative=False,
                    is_historical=to_snake_case(t_name) in HISTORICAL_KEYWORDS,
                    primary_key=pk_list,
                    columns=cols,
                    indexes=[],
                    tutor_explanation=f"Tabla '{t_name}' generada exactamente desde tu notación relacional compacta ({len(cols)} columnas).",
                )
            )

        relations: List[RelationModel] = []
        table_map = {t.name: t for t in tables}
        for src_tbl, src_col, raw_tgt_tbl, raw_tgt_col, on_del in raw_relations_pending:
            resolved_tgt_tbl = table_names_ci.get(raw_tgt_tbl.lower(), raw_tgt_tbl)
            resolved_tgt_col = raw_tgt_col
            if src_tbl in table_map:
                col_obj = next((c for c in table_map[src_tbl].columns if c.name == src_col), None)
                if col_obj:
                    col_obj.fk_target_table = resolved_tgt_tbl
                    col_obj.fk_target_column = resolved_tgt_col
                    if resolved_tgt_tbl in table_map:
                        tgt_col_obj = next(
                            (tc for tc in table_map[resolved_tgt_tbl].columns if tc.name.lower() == resolved_tgt_col.lower()),
                            None,
                        )
                        if tgt_col_obj:
                            col_obj.fk_target_column = tgt_col_obj.name
                            resolved_tgt_col = tgt_col_obj.name
                            col_obj.data_type = tgt_col_obj.data_type
                            col_obj.length = tgt_col_obj.length
            relations.append(
                RelationModel(
                    id=f"rel_{src_tbl}_{src_col}_{resolved_tgt_tbl}",
                    source_table=src_tbl,
                    source_column=src_col,
                    target_table=resolved_tgt_tbl,
                    target_column=resolved_tgt_col,
                    cardinality="1:N",
                    on_delete=on_del,  # type: ignore[arg-type]
                    on_update="CASCADE",
                    tutor_explanation=f"Relación 1:N explícita ({on_del}): '{src_tbl}.{src_col}' -> '{resolved_tgt_tbl}.{resolved_tgt_col}'.",
                )
            )

        self._layout_tables_cleanly(tables)
        return MasterSchemaContract(
            db_name=final_db_name,
            ddl_identifier=ddl_ident,
            title=final_title,
            description=raw_text[:280] + ("..." if len(raw_text) > 280 else ""),
            source_prompt=raw_text,
            dialect=dialect,  # type: ignore[arg-type]
            collation=self._extract_collation(raw_text),
            is_deployed=False,
            version=1,
            updated_at=datetime.now().isoformat(timespec="seconds"),
            tables=tables,
            relations=relations,
            audit_alerts=[],
            tutor_metadata={
                "parser_mode": "compact_relational",
                "nlp_summary": f"Modo Notación Relacional Compacta: {len(tables)} tabla(s) ({', '.join(t.name for t in tables)}) generadas con fidelidad exacta.",
                "detected_entities": [t.name for t in tables],
            },
        )

    # ==========================================================================
    # MODO 1B (PRIORITARIO): ANALIZADOR DE ESPECIFICACIÓN ESTRUCTURADA EXPLÍCITA
    # ==========================================================================

    def _is_structured_spec(self, raw_text: str) -> bool:
        """Detecta si el texto contiene definiciones estructuradas explícitas (Tabla/Table <NOMBRE> + columnas tipadas)."""
        table_headers = list(
            re.finditer(
                r"(?:^|[\n.;:•\-]\s*)(?:\*\*)?(?:Tabla|Table)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\*\*)?\s*(?:\([^)]*\))?\s*:",
                raw_text,
                flags=re.IGNORECASE,
            )
        )
        if not table_headers:
            return False
        has_typed_cols = bool(
            re.search(
                r"[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*(?:(?:tipo|type)\s+)?(?:SMALLINT|TINYINT|BIGINT|INTEGER|INT|VARCHAR|CHAR|DECIMAL|NUMERIC|DATE|TIME|DATETIME|BOOLEAN|TEXT|columna\s+calculada|computed\s+column|calculated|calculad[ao])",
                raw_text,
                flags=re.IGNORECASE,
            )
        )
        return len(table_headers) >= 1 and has_typed_cols

    def _parse_structured_specification(
        self,
        raw_text: str,
        db_name: Optional[str] = None,
        dialect: str = "sqlite",
        preserve_db_name: bool = False,
    ) -> MasterSchemaContract:
        # 1. Detectar nombre de base de datos y cotejamiento (collation)
        inferred_raw = self._extract_explicit_db_raw(raw_text)
        inferred_db = to_snake_case(inferred_raw) if inferred_raw else None
        ddl_ident: Optional[str] = None
        if preserve_db_name and db_name and to_snake_case(db_name):
            final_db_name = to_snake_case(db_name)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", db_name.strip()):
                ddl_ident = db_name.strip()
        elif inferred_db:
            final_db_name = inferred_db
            ddl_ident = inferred_raw
        elif db_name and to_snake_case(db_name) not in ("proyecto_chemysql", "proyecto_sgbd", "nuevo_proyecto"):
            final_db_name = to_snake_case(db_name)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", db_name.strip()):
                ddl_ident = db_name.strip()
        else:
            final_db_name = to_snake_case(db_name or "proyecto_estructurado")
        final_title = (
            ddl_ident
            if (ddl_ident and "_" not in ddl_ident)
            else f"Base de Datos {final_db_name.replace('_', ' ').title()}"
        )

        collation = self._extract_collation(raw_text)

        # 2. Localizar todos los bloques "Tabla/Table <NOMBRE> (descripción opcional):"
        header_pattern = re.compile(
            r"(?:^|[\n.;:•\-]\s*)(?:\*\*)?(?:Tabla|Table)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\*\*)?\s*(?:\(([^)]*)\))?\s*:",
            flags=re.IGNORECASE,
        )
        matches = list(header_pattern.finditer(raw_text))

        tables: List[TableModel] = []
        raw_relations_pending: List[Tuple[str, str, str, str, str]] = []
        table_names_ci: Dict[str, str] = {}

        for idx, m in enumerate(matches):
            t_name = m.group(1).strip()
            t_desc = (m.group(2) or "").strip()
            body_start = m.end()
            body_end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw_text)
            body_text = raw_text[body_start:body_end].strip()

            table_names_ci[t_name.lower()] = t_name
            table_names_ci[to_singular(t_name).lower()] = t_name
            table_names_ci[to_plural(t_name).lower()] = t_name

            # 3. Extraer declaración de clave primaria compuesta al cierre de la tabla si existe (ES / EN, con o sin paréntesis)
            composite_pk_cols: List[str] = []
            m_comp_pk = re.search(
                r"(?:(?:la\s+)?clave\s+primaria(?:\s+de\s+[A-Za-z0-9_]+)?\s+(?:es\s+una\s+)?(?:clave\s+primaria\s+)?compuesta|composite\s+primary\s+key)[^.(]*\(([^)]+)\)",
                body_text,
                flags=re.IGNORECASE,
            )
            if not m_comp_pk:
                m_comp_pk = re.search(
                    r"PRIMARY\s+KEY\s*\(([^)]+)\)",
                    body_text,
                    flags=re.IGNORECASE,
                )
            if not m_comp_pk:
                m_comp_pk = re.search(
                    r"(?:(?:la\s+)?clave\s+primaria(?:\s+de\s+[A-Za-z0-9_]+)?\s+(?:est[aá]\s+)?(?:formada|compuesta)\s+por|primary\s+key\s+(?:consisting|composed)\s+of)\s+([A-Za-z0-9_,\s]+?)(?:\.|\n|$)",
                    body_text,
                    flags=re.IGNORECASE,
                )
            if m_comp_pk:
                raw_pk_group = re.sub(r"\s+(?:y|and)\s+", ",", m_comp_pk.group(1), flags=re.IGNORECASE)
                composite_pk_cols = [
                    c.strip().strip("`'\"")
                    for c in raw_pk_group.split(",")
                    if c.strip()
                ]
                body_for_cols = body_text[: m_comp_pk.start()].strip()
            else:
                body_for_cols = body_text

            # 4. Extraer cada columna explícita "<col_name>: <especificación>"
            col_header_pat = re.compile(
                r"(?:^|[\n;•]\s*|\.\s+)(?:[-*]\s*)?(?:\*\*)?([a-zA-Z_][a-zA-Z0-9_]*)(?:\*\*)?\s*:\s*"
            )
            col_matches = list(col_header_pat.finditer(body_for_cols))

            cols: List[ColumnModel] = []
            for c_idx, cm in enumerate(col_matches):
                col_name = cm.group(1).strip()
                if col_name.lower() in ("tabla", "nota", "notas", "importante", "restriccion", "restricciones"):
                    continue
                spec_start = cm.end()
                spec_end = col_matches[c_idx + 1].start() if c_idx + 1 < len(col_matches) else len(body_for_cols)
                spec_text = body_for_cols[spec_start:spec_end].strip().rstrip(".;")

                col_model, fk_info = self._parse_structured_column(col_name, spec_text, t_name)
                cols.append(col_model)
                if fk_info:
                    raw_relations_pending.append((t_name, col_name, fk_info[0], fk_info[1], fk_info[2]))

            # 5. Aplicar clave primaria compuesta si se declaró
            pk_list: List[str] = []
            if composite_pk_cols:
                pk_set = {c.lower() for c in composite_pk_cols}
                for col in cols:
                    if col.name.lower() in pk_set:
                        col.is_pk = True
                        col.nullable = False
                        pk_list.append(col.name)
            else:
                pk_list = [c.name for c in cols if c.is_pk]

            is_hist = to_snake_case(t_name) in HISTORICAL_KEYWORDS or to_singular(t_name) in HISTORICAL_KEYWORDS
            tables.append(
                TableModel(
                    name=t_name,
                    description=t_desc or f"Tabla {t_name} definida por especificación técnica estructurada.",
                    is_associative=False,
                    is_historical=is_hist,
                    primary_key=pk_list,
                    columns=cols,
                    indexes=[],
                    tutor_explanation=(
                        f"Tabla '{t_name}' generada con fidelidad exacta a tu especificación técnica"
                        + (
                            f" con clave primaria compuesta ({', '.join(pk_list)})."
                            if len(pk_list) > 1
                            else f" ({len(cols)} columnas explícitas)."
                        )
                    ),
                )
            )

        # 6. Resolver y construir relaciones de claves foráneas en la dirección exacta declarada
        relations: List[RelationModel] = []
        table_map = {t.name: t for t in tables}
        for src_tbl, src_col, raw_tgt_tbl, raw_tgt_col, fk_on_delete in raw_relations_pending:
            resolved_tgt_tbl = table_names_ci.get(raw_tgt_tbl.lower(), raw_tgt_tbl)
            resolved_tgt_col = raw_tgt_col

            if src_tbl in table_map:
                col_obj = next((c for c in table_map[src_tbl].columns if c.name == src_col), None)
                if col_obj:
                    col_obj.fk_target_table = resolved_tgt_tbl
                    col_obj.fk_target_column = resolved_tgt_col
                    if resolved_tgt_tbl in table_map:
                        tgt_col_obj = next(
                            (
                                tc
                                for tc in table_map[resolved_tgt_tbl].columns
                                if tc.name.lower() == resolved_tgt_col.lower()
                            ),
                            None,
                        )
                        if tgt_col_obj:
                            col_obj.fk_target_column = tgt_col_obj.name
                            resolved_tgt_col = tgt_col_obj.name
                            col_obj.data_type = tgt_col_obj.data_type
                            col_obj.length = tgt_col_obj.length
                            type_label = (
                                f"{col_obj.data_type}({col_obj.length})"
                                if col_obj.length
                                else col_obj.data_type
                            )
                            col_obj.tutor_explanation = (
                                f"Columna '{col_obj.name}' ({type_label}) en '{src_tbl}', "
                                f"clave foránea sincronizada con '{resolved_tgt_tbl}.{tgt_col_obj.name}'."
                            )

            relations.append(
                RelationModel(
                    id=f"rel_{src_tbl}_{src_col}_{resolved_tgt_tbl}",
                    source_table=src_tbl,
                    source_column=src_col,
                    target_table=resolved_tgt_tbl,
                    target_column=resolved_tgt_col,
                    cardinality="1:N",
                    on_delete=fk_on_delete,  # type: ignore[arg-type]
                    on_update="CASCADE",
                    tutor_explanation=(
                        f"Relación 1:N explícita ({fk_on_delete}): '{src_tbl}.{src_col}' referencia a "
                        f"'{resolved_tgt_tbl}.{resolved_tgt_col}'."
                    ),
                )
            )

        self._layout_tables_cleanly(tables)

        return MasterSchemaContract(
            db_name=final_db_name,
            ddl_identifier=ddl_ident,
            title=final_title,
            description=raw_text[:280] + ("..." if len(raw_text) > 280 else ""),
            source_prompt=raw_text,
            dialect=dialect,  # type: ignore[arg-type]
            collation=collation,
            is_deployed=False,
            version=1,
            updated_at=datetime.now().isoformat(timespec="seconds"),
            tables=tables,
            relations=relations,
            audit_alerts=[],
            tutor_metadata={
                "parser_mode": "structured_specification",
                "nlp_summary": (
                    f"Modo Especificación Estructurada: se respetaron exactamente las {len(tables)} tablas declaradas "
                    f"({', '.join(t.name for t in tables)}) con sus tipos SQL, restricciones CHECK/DEFAULT, columnas calculadas y claves primarias."
                ),
                "detected_entities": [t.name for t in tables],
            },
        )

    def _extract_collation(self, raw_text: str) -> Optional[str]:
        m_explicit = re.search(
            r"\b(utf8mb4_[a-z0-9_]+|Modern_Spanish_[A-Z_]+|Latin1_General_[A-Z_]+)\b",
            raw_text,
            flags=re.IGNORECASE,
        )
        if m_explicit:
            return m_explicit.group(1)
        norm = strip_accents(raw_text.lower())
        if ("insensible" in norm and "mayuscula" in norm and ("acento" in norm or "tilde" in norm)) or "ci/ai" in norm or "ci_ai" in norm:
            return "utf8mb4_0900_ai_ci"
        if "cotejamiento" in norm or "collation" in norm or ("insensible" in norm and "mayuscula" in norm):
            return "utf8mb4_spanish_ci"
        return None

    def _parse_structured_column(
        self, col_name: str, spec_text: str, table_name: str
    ) -> Tuple[ColumnModel, Optional[Tuple[str, str, str]]]:
        norm_spec = strip_accents(spec_text.lower())

        # 1. Tipo SQL y longitud/precisión
        data_type = "VARCHAR"
        length: Optional[int] = None
        m_type = re.search(
            r"\b(DECIMAL\s*\(\s*\d+\s*,\s*\d+\s*\)|NUMERIC\s*\(\s*\d+\s*,\s*\d+\s*\)|VARCHAR\s*\(\s*\d+\s*\)|CHAR\s*\(\s*\d+\s*\)|SMALLINT|TINYINT|BIGINT|INTEGER|INT|DATETIME|TIMESTAMP|DATE|TIME|BOOLEAN|TEXT|FLOAT|REAL)(?=\s|[,.;:\)]|$)",
            spec_text,
            flags=re.IGNORECASE,
        )
        if m_type:
            raw_type = re.sub(r"\s+", "", m_type.group(1).upper())
            m_len = re.match(r"^(VARCHAR|CHAR)\((\d+)\)$", raw_type)
            if m_len:
                data_type = m_len.group(1)
                length = int(m_len.group(2))
            else:
                data_type = raw_type
        else:
            # Si es columna calculada sin tipo explícito, usar DECIMAL(10,2)
            if any(w in norm_spec for w in ("calculad", "generad", "derivad", "producto de")):
                data_type = "DECIMAL(10,2)"
            else:
                sem = infer_column_type(col_name)
                data_type = str(sem["data_type"])
                length = sem["length"]  # type: ignore[assignment]

        # 2. Columna calculada / generada (ES / EN)
        computed_expr: Optional[str] = None
        if any(w in norm_spec for w in ("calculad", "generad", "generated always", "columna derivada", "computed", "calculated", "derived")):
            m_expr = re.search(
                r"(?:(?:como|as)\s+(?:el\s+producto\s+de\s+|el\s+resultado\s+de\s+|la\s+formula\s+|the\s+product\s+of\s+)?|as\s*\(|=\s*|\(\s*)([a-zA-Z_][a-zA-Z0-9_]*\s*[\*\/\+\-]\s*[a-zA-Z0-9_]+)",
                spec_text,
                flags=re.IGNORECASE,
            )
            if m_expr:
                computed_expr = re.sub(r"\s+", " ", m_expr.group(1).strip())

        # 3. Clave primaria, autoincremental, unicidad y nulabilidad (ES / EN)
        is_pk = bool(
            re.search(r"\b(?:clave\s+primaria|primary\s+key)\b", norm_spec)
            and "compuesta" not in norm_spec
            and "composite" not in norm_spec
        )
        auto_inc = bool(re.search(r"\b(?:auto_increment|autoincrement|identity|autoincremental)\b", norm_spec))
        # Evitar falsos positivos de "una única instalación" dentro de notas de cardinalidad
        spec_without_rel_note = re.sub(r"\((?:relacion|relationship)\s+[^)]*\)", "", norm_spec)
        is_unique = bool(
            re.search(r"\b(?:unique|valor\s+unic[oa]|no\s+repetible|irrepetible)\b|(?:^|,\s*)unic[oa]\b", spec_without_rel_note)
        )

        if re.search(r"\b(?:not\s+null|obligatorio|obligatoria|no\s+nulo|required|mandatory)\b", norm_spec) or is_pk:
            nullable = False
        elif re.search(r"\b(?:opcional|optional|puede\s+ser\s+nulo|permite\s+null|nullable)\b", norm_spec):
            nullable = True
        else:
            nullable = True

        # 4. Valor por defecto (DEFAULT ...)
        default_val: Optional[str] = None
        m_def = re.search(r"\bDEFAULT\s+('[^']*'|\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*)", spec_text, flags=re.IGNORECASE)
        if not m_def:
            m_def = re.search(r"por\s+defecto\s+(?:de\s+)?('[^']*'|\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*)", norm_spec)
        if m_def:
            cand_def = m_def.group(1).strip("'\"")
            if cand_def.lower() not in ("si", "no", "se", "el", "la", "un", "una"):
                default_val = cand_def

        # 5. Restricción CHECK (...) y valores enumerados en prosa ("valores 'S' o 'N'", "entre 'pendiente', 'pagado'")
        check_expr: Optional[str] = None
        m_chk_explicit = re.search(r"\bCHECK\s*\(([^)]+)\)", spec_text, flags=re.IGNORECASE)
        if m_chk_explicit:
            check_expr = m_chk_explicit.group(1).strip()
        else:
            for paren_m in re.finditer(r"\(([^()]{3,120})\)", spec_text):
                inner = paren_m.group(1).strip()
                if re.search(r"(?:>=|<=|<>|!=|>|<|\bBETWEEN\b|\bIN\s*\()", inner, flags=re.IGNORECASE):
                    parts_or = re.split(r",\s*o\s+", inner, flags=re.IGNORECASE)
                    if len(parts_or) > 1:
                        best = next((p.strip() for p in parts_or if "BETWEEN" in p.upper()), parts_or[0].strip())
                        check_expr = best
                    else:
                        check_expr = inner
                    break
        if not check_expr:
            m_enum_clause = re.search(
                r"\b(?:valores(?:\s+posibles|\s+permitidos)?|entre|solo|values|allowed\s+values)\s*:?\s*((?:'[^']+'(?:\s*(?:,|o|y|or|and)\s*)?){2,})",
                spec_text,
                flags=re.IGNORECASE,
            )
            if m_enum_clause:
                literals = re.findall(r"'([^']+)'", m_enum_clause.group(1))
                if len(literals) >= 2:
                    quoted_vals = ", ".join(f"'{v}'" for v in literals)
                    check_expr = f"{col_name} IN ({quoted_vals})"

        # 6. Clave foránea (FOREIGN KEY -> tabla(columna)) + ON DELETE (ES / EN)
        is_fk = False
        fk_info: Optional[Tuple[str, str, str]] = None
        fk_on_delete = "RESTRICT"
        if re.search(r"\b(?:on\s+delete\s+cascade|en\s+cascada|borrado\s+en\s+cascada)\b", norm_spec):
            fk_on_delete = "CASCADE"
        elif re.search(r"\b(?:on\s+delete\s+set\s+null|poner\s+a\s+null)\b", norm_spec):
            fk_on_delete = "SET NULL"
        elif re.search(r"\b(?:on\s+delete\s+restrict|on\s+delete\s+no\s+action)\b", norm_spec):
            fk_on_delete = "RESTRICT"

        if re.search(r"\b(?:clave\s+foranea|foreign\s+key|referencia\s+a|apunta\s+a|references|referencing)\b", norm_spec):
            is_fk = True
            m_fk1 = re.search(
                r"(?:referencia|apunta)\s+a\s+(?:(?:la\s+)?columna\s+|(?:el\s+)?campo\s+)?[`\"']?([a-zA-Z_][a-zA-Z0-9_]*)[`\"']?\s+de\s+(?:la\s+)?tabla\s+[`\"']?([a-zA-Z_][a-zA-Z0-9_]*)[`\"']?",
                spec_text,
                flags=re.IGNORECASE,
            )
            m_fk2 = re.search(
                r"(?:REFERENCES|REFERENCING|tabla|table)\s+[`\"']?([a-zA-Z_][a-zA-Z0-9_]*)[`\"']?\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)",
                spec_text,
                flags=re.IGNORECASE,
            )
            m_fk3 = re.search(
                r"(?:references|referencing)\s+(?:column\s+|field\s+)?[`\"']?([a-zA-Z_][a-zA-Z0-9_]*)[`\"']?\s+(?:of|in|from)\s+(?:table\s+)?[`\"']?([a-zA-Z_][a-zA-Z0-9_]*)[`\"']?",
                spec_text,
                flags=re.IGNORECASE,
            )
            if m_fk1:
                fk_info = (m_fk1.group(2).strip(), m_fk1.group(1).strip(), fk_on_delete)
            elif m_fk2:
                fk_info = (m_fk2.group(1).strip(), m_fk2.group(2).strip(), fk_on_delete)
            elif m_fk3:
                fk_info = (m_fk3.group(2).strip(), m_fk3.group(1).strip(), fk_on_delete)

        tutor_desc = (
            f"Columna calculada automáticamente a partir de `{computed_expr}` (no requiere inserción manual)."
            if computed_expr
            else f"Columna '{col_name}' ({data_type}{f'({length})' if length else ''}) definida explícitamente en '{table_name}'."
        )

        col = ColumnModel(
            name=col_name,
            data_type=data_type,
            length=length,
            nullable=nullable,
            default_value=default_val,
            is_pk=is_pk,
            is_fk=is_fk,
            is_unique=is_unique,
            auto_increment=auto_inc,
            check_constraint=check_expr,
            computed_expression=computed_expr,
            computed_storage="VIRTUAL",
            fk_target_table=fk_info[0] if fk_info else None,
            fk_target_column=fk_info[1] if fk_info else None,
            description=spec_text[:140],
            tutor_explanation=tutor_desc,
        )
        return col, fk_info
