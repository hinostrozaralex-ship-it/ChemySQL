# Changelog

Todos los cambios relevantes de **ChemySQL** se documentan en este archivo.

## [1.11.0] - 2026-12-15

### Añadido
* **Navegador en Árbol de Esquemas (estilo MySQL Workbench):**
  * Nuevo árbol desplegable en la barra izquierda (`Esquemas (BD)`) con filtro en tiempo real (`Filtrar objetos...`), carga perezosa de esquemas inactivos y jerarquía completa `BD → Tablas → Columnas / Índices / Claves Foráneas` y `Vistas`.
  * Acciones rápidas en hover sobre cada BD y tabla: `+` (Nueva tabla), **Ver datos**, **Estructura**, **`SELECT *`** rápido en el Editor SQL, **Clonar** y **Eliminar**.
* **Pestaña central `Estructura` y Creador de Tablas (estilo phpMyAdmin):**
  * Vista general de tablas de la BD con asistente rápido **"Crear nueva tabla"** (`Nombre` + `Número de columnas`).
  * Rejilla visual tipo hoja de cálculo para definir o editar columnas (`Nombre`, `Tipo`, `Longitud/Valores`, `Predeterminado`, `NULL`, `Índice PRIMARY/UNIQUE/INDEX`, `A_I`, **Clave Foránea con `ON DELETE`**, reordenar y `+ Añadir N columnas`).
  * Botón **`Previsualizar SQL`** antes de guardar, **`Guardar Borrador`** y **`Guardar y Desplegar`** directo en SQLite, más salto en 1 clic a **Examinar Datos** e **`+ Insertar Fila`** en el Explorador.

## [1.10.0] - 2026-12-15

### Añadido
* **Importador universal de bases de datos y volcados SQL multi-motor:**
  * Importación directa (botón **Importar BD / .sql**, **Drag & Drop** o **Abrir con ChemySQL** en Windows) desde **MySQL / MariaDB / XAMPP / phpMyAdmin**, **PostgreSQL (`pg_dump` incluyendo `COPY ... FROM stdin`)**, **SQL Server (T-SQL / `[dbo].[tabla]` / `IDENTITY` / `GO`)**, **Oracle (`VARCHAR2`, `NUMBER`, `CLOB`, `SYSDATE`)**, **SQLite** (`.db`/`.sqlite`/`.sqlite3`/`.db3`/`.s3db`) y **backups comprimidos `.sql.gz` y `.zip`**.
  * Autodetección automática por contenido y dialecto origen, cargando al instante el **Lienzo ER**, **Diagrama Relacional (Chen/Tablas)**, **Explorador de Datos** y **Editor SQL**.
  * Registro ampliado en el instalador Windows (`Inno Setup`) para todas las extensiones SQL y SQLite.

### Seguridad, correcciones y rendimiento
* **Endurecimiento del motor SQLite y Auditor:**
  * `set_authorizer` (bloqueo de `ATTACH`/`DETACH DATABASE`) y `set_progress_handler` (límite anti-DoS) en consultas y parser DDL; protección de la carpeta reservada `backups`; backups seguros con `sqlite3.Connection.backup()` y escrituras JSON atómicas.
  * Corregidos bypasses del Escudo Anti-Desastres (`WHERE` en cadenas/subconsultas, `WHERE 2=2`, `UPDATE OR IGNORE`, `DROP VIEW`), regex de recomendación de índices en `analyze_query_plan`, `split_sql_statements` (triggers `BEGIN...END`, backticks, `[...]`), CTEs DML en transacciones y morfología `to_singular`.
* **Correcciones y rendimiento en Frontend:**
  * Corregido el arrastre de tablas/vistas en el Lienzo ER (evitando destruir nodos DOM en `mousedown`), relaciones reflexivas en cualquier orientación y restauración de leyenda/estado en `relational_diagram.js`, cierre de XSS en `tutor_module.js`, soporte de PK naturales en el constructor de relaciones y edición inline de celdas en el Explorador.
  * Caché por `mtime` en `list_databases()`, renderizado perezoso del Diagrama Relacional, resaltado SQL sin reconstrucción al mover el cursor, Undo inteligente de maquetación sin invalidar `is_deployed` e i18n ES/EN completo en barra de estado.

## [1.9.1] - 2026-12-11

### Mejorado
* **Auto-layout inteligente por grafo y anti-colisión de rombos en Conceptual (Chen):**
  * Distribuye automáticamente las entidades partiendo del nodo más conectado (hub) mediante BFS para colocar nodos con reflexivas, hojas y cadenas derivadas sin cruces de líneas.
  * Desvía automáticamente cualquier rombo binario cuya línea atraviese una entidad intermedia o colisione con otro rombo, y elige el lateral más libre para relaciones reflexivas.

## [1.9.0] - 2026-12-11

### Añadido y mejorado
* **Motor `Texto a Esquema` de Enunciados Narrativos Académicos + Modo `PK Natural (Académico)`:**
  * Nuevo analizador de prosa académica (`"De cada ENTIDAD se guarda / anota..."`) que extrae con fidelidad exacta los atributos mencionados (sin columnas inventadas de plantilla), frases compuestas (`num_profesor`, `fecha_alta`, `fecha_nacimiento`, `email`, `edad_minima`) y enumerados entre paréntesis (`tipo (coche o moto)` → `CHECK (tipo IN ('coche', 'moto'))`).
  * Nuevo conmutador **`PK Natural (Académico)`** (ES/EN) para generar claves primarias naturales del enunciado (`codigo`, `num_profesor`, `matricula`, `dni`), FKs tipadas heredadas (`cod_sede`, `num_mentor`, `dni_alumno`, `cod_permiso`) y PK compuestas en tablas asociativas y multivaluadas.
  * Detección oración por oración de relaciones **1:N direccionales** con verbos reales (*Trabaja*, *Pertenece*, *Inscribe*) y cardinalidades `(min,max)` reales (`(0,N)`, `(1,N)`, `(1,1)`, `(0,1)`), **reflexivas generales** con roles (`mentor` / `mentorizado`, `ON DELETE SET NULL`), **N:M nombradas con atributos propios** (`matricula` con `fecha`, `precio`) y **atributos multivaluados en 1FN** (`telefono_alumno`).
  * Corregida morfología española (`sedes → sede`) y deduplicación de sinónimos (evitando tablas duplicadas como `estudiantes` y `alumnos`), más detección automática del nombre propio del proyecto (*"La autoescuela ConduceYa..."* → `conduceya`).
* **Diagrama Conceptual (Chen) enriquecido:**
  * Muestra verbos reales en los rombos, cardinalidades exactas `(0,N)/(1,N)/(0,1)/(1,1)`, roles reales en relaciones reflexivas y **óvalo doble** para atributos multivaluados (conservando la tabla normalizada 1FN en Paso a Tablas y SQL).

## [1.8.2] - 2026-12-10

### Corregido y pulido
* **Corrección de bugs en exportación, estado e importación:**
  * Corregido `ReferenceError` en `saveProjectBundle()` (`relDiagram`) para que **Guardar Proyecto** y el auto-guardado generen correctamente `<proyecto>_chen.png`, `<proyecto>_er.png` y `<proyecto>.chemysql`.
  * `getChenPngDataUrl()` ahora inicializa `this.render(targetContract)` antes de exportar, garantizando maquetación y verbos personalizados aun sin abrir previamente la pestaña de Diagrama Relacional.
  * Reseteo del botón de confirmación al cancelar una migración destructiva en el modal (`closeDel()`).
  * `import_project_bundle()` ahora restaura `active_sql_script` en el Editor SQL y sincroniza la subcarpeta completa del proyecto.
  * `Actualizar BD` detecta scripts con `DROP`/`ALTER` explícitos y aplica reconstrucción limpia atómica con respaldo `.db.bak` y `ROLLBACK`.
  * Sincronizada la caché de recursos frontend (`?v=30`) para `styles.css` y todos los módulos JS.
* **Pulido de interfaz (`unslop`):**
  * Jerarquía tipográfica refinada (`font-weight: 600/500`, cifras `tabular-nums`, sin tracking negativo en textos pequeños ni itálicas innecesarias en `NULL` / *Ghost Text*).
  * Transiciones explícitas con curva `--ease-out`, feedback táctil en botones y anillos `:focus-visible` accesibles en todos los controles.

## [1.8.1] - 2026-11-30

### Añadido y mejorado
* **Botón `Actualizar BD` (Modo Híbrido Inteligente) junto a `Ejecutar SQL`:**
  * Permite editar scripts `CREATE TABLE` / `INSERT` y re-aplicarlos directamente en 1 clic sin sufrir errores de *"table already exists"* ni claves duplicadas.
  * **Estrategia híbrida automática (directa, con respaldo `.db.bak` en `backups/`):**
    * Si el script es **solo DDL** (`CREATE TABLE` / `CREATE VIEW`, sin `INSERT`) sobre una BD con datos, migra el esquema **preservando las filas existentes**.
    * Si el script incluye **`CREATE TABLE` + `INSERT`** (o la BD está vacía), realiza una **reconstrucción limpia atómica** dentro de una transacción (`BEGIN` / `PRAGMA foreign_key_check` / `COMMIT` / `ROLLBACK`) que restaura todo intacto si hay algún error SQL.
  * **Recuperación en 1 clic:** si en `Ejecutar SQL` normal salta `table X already exists`, el banner de error muestra el botón directo **`Actualizar BD con este script`**.

## [1.8.0] - 2026-11-30

### Añadido y mejorado
* **Carpeta Dedicada por Proyecto y Auto-Guardado Completo (`<carpeta>/<proyecto>/`):**
  * Cada proyecto ahora vive en su propia subcarpeta dentro del espacio de trabajo conectado (con compatibilidad y migración transparente de proyectos planos `.db` anteriores).
  * Nuevo botón **`Guardar Proyecto`** en la cabecera y sincronización automática al desplegar/actualizar el esquema: guarda y mantiene actualizados `.chemysql` (paquete portable completo con `.db` embebido, maquetación e historial), `.db`, `.mysql` (DDL MySQL), `.sql` (DDL estándar/SQLite), `_script.sql` (script activo del Editor SQL), `_chen.png` (Diagrama Conceptual Chen 2x) y `_er.png` (Lienzo ER 2x).
* **Aislamiento Total de Proyectos, Clonación (`_v2`) y Confirmación `CREATE DATABASE / USE`:**
  * Modal de confirmación (**Aislamiento de Proyecto SQL**) cuando el script del editor contiene `CREATE DATABASE` o `USE` hacia otra base de datos distinta a la activa: permite elegir entre ejecutar aislado dentro del proyecto actual o abrir/crear el otro proyecto, evitando errores falsos de *"la tabla ya existe"*.
  * Botón **Clonar (`_v2`)** en 1 clic sobre cada tarjeta de proyecto del panel lateral para crear nuevas versiones 100 % independientes en su propia carpeta.
  * Auto-nombrado seguro en `+ Nuevo Proyecto` y respeto estricto del nombre elegido (`preserve_db_name`) al generar esquemas desde texto.
* **Motor `Texto a Esquema` de Alta Precisión:**
  * Conmutador **Modo Estricto vs. Enriquecido** en la barra `Texto a Esquema` para crear únicamente las columnas citadas explícitamente cuando se requiera máxima fidelidad.
  * Captura de **atributos libres personalizados** en español e inglés (`aforo`, `licencia`, `bio`, `peso`, `altura`, etc.) con inferencia semántica ampliada.
  * Detección de **relaciones direccionales (`1:1`, `1:N`, `N:M`), reflexivas (`empleados → jefe_id`, `categorias → categoria_padre_id`)** y políticas `ON DELETE CASCADE` desde el texto.
  * Soporte de **notación relacional compacta** tipo libro de texto (`SOCIO(num_socio PK, dni CHAR(9) UNIQUE, ...)`), extracción automática de `CHECK IN (...)` desde prosa (`valores 'S' o 'N'`) y claves primarias compuestas sin paréntesis obligatorios.

## [1.7.0] - 2026-11-26

### Añadido y mejorado
* **Fidelidad DDL Multi-Dialecto y Exportación SQL Completa:**
  * Selector **`IF NOT EXISTS: OFF / ON`** en el Editor DDL para alternar entre scripts estándar limpios (`CREATE DATABASE ...; CREATE TABLE ...;`) y scripts idempotentes.
  * `parse_ddl_to_contract` ahora lee `CREATE DATABASE`, `USE` y `COLLATE` respetando identificadores exactos (ej. `Polideportivo`) y preserva descripciones, cardinalidades (`1:1`, `N:M`), `is_associative`, `is_historical` y dependencias funcionales al sincronizar código DDL ↔ Lienzo ER (con soporte completo de `Ctrl+Z` / `Ctrl+Y`).
  * Prevención automática de rutas convergentes/cíclicas de cascada en SQL Server (error T-SQL 1785), tipos `NVARCHAR(MAX)`/`DOUBLE PRECISION` y botón **`Exportar BD + Datos (.sql)`** en orden topológico (`DDL + INSERT` con `SET IDENTITY_INSERT` cuando procede).
* **Proyecto Portable (`.chemysql`), Persistencia de Maquetación y Escudo Pre-Migración:**
  * Nuevo formato portable **`.chemysql`** (`Abrir .chemysql` / `Guardar .chemysql`) que empaqueta Contrato Maestro, coordenadas ER/Chen/Tablas, verbos personalizados, historial de migraciones y la base `.db` embebida.
  * Guardado automático de la maquetación visual de todos los diagramas en `.schema.json`.
  * Respaldo automático pre-migración en `workspaces/backups/*.db.bak` y diálogo preventivo con recuento de filas afectadas antes de desplegar migraciones que eliminen tablas o columnas con datos.
* **Diagrama Relacional Académico Pulido (ASIR):**
  * Título del proyecto dentro del lienzo y de los archivos **SVG / PNG** exportados.
  * Algoritmo anti-colisión angular en **Conceptual (Chen)** para que los atributos no se superpongan con conectores verticales, soporte de relaciones **N-arias / ternarias ($\ge 3$ FKs)** y conmutador **`Mostrar FK Débil`** con discriminadores subrayados discontinuos.
  * Leyenda **`fx` (Calculada)** y conmutador **`Mostrar Tipos / FK`** en **Paso a Tablas** para visualizar tipos físicos y políticas `ON DELETE` sobre los arcos.
* **Vistas (`CREATE VIEW`), Lógica `NULL`, Álgebra Relacional y `GROUP BY` Guiado:**
  * Soporte completo de vistas virtuales en modelo Pydantic, SQLite, transpilador multi-dialecto, Lienzo ER, Inspector, autocompletado SQL y Explorador de Datos (solo lectura).
  * Detección en vivo de trampas con `NULL` (`= NULL`, `!= NULL`, `<> NULL` y `NOT IN (SELECT ...)` sin `IS NOT NULL`) tanto al escribir como al ejecutar.
  * Traductor determinista a **Álgebra Relacional** ($\pi, \sigma, \bowtie, \times, \gamma, \tau, \cup, \cap, -$) en Modo Tutor y Constructor Guiado ampliado con `IS NULL`, `GROUP BY`, agregaciones y `HAVING`.
* **Motor Matemático de Normalización Formal (2FN–4FN) y Desnormalización Controlada:**
  * Editor de Dependencias Funcionales (`A -> B`) y Multivaluadas (`A ->> B`) en el Inspector de Tabla con cálculo de **Claves Candidatas minimales**, evaluación automática de **2FN, 3FN, FNBC (Boyce-Codd) y 4FN**, orientaciones de **desnormalización controlada** en tablas históricas y **Calculadora en vivo de Cierre de Atributos ($X^+$)**.

## [1.6.0] - 2026-11-26

### Añadido y mejorado
* **Auditor Empresarial Avanzado:** Índice de Salud del Esquema (`0–100` y grado `A+`–`D`), filtros por categoría, botón **"Corregir Todo"** (`POST /api/schema/audit/fix-all`) y exportación de informe técnico en Markdown (`.md`).
* **Nuevas reglas deterministas (ES/EN):** detección de **2ª y 3ª Forma Normal (2FN / 3FN)**, seguridad en contraseñas cortas (`VARCHAR(255)` auto-fix), identificadores PII sin `UNIQUE`, reglas de dominio `CHECK (>= 0)`, ciclos de claves foráneas, tablas aisladas y palabras reservadas SQL.
* **Auditoría de anti-patrones en consultas SQL:** detección de `JOIN` sin `ON` (producto cartesiano), `LIKE '%texto%'`, funciones no SARGables en `WHERE` y `SELECT *` en consultas con `JOIN`.
* **Resaltado visual de línea con error en el Editor SQL:** marca la línea fallida en el margen (`● N`) y dentro del código con tarjeta estructurada de error, estado de `ROLLBACK` atómico y salto en 1 clic.

## [1.5.0] - 2026-11-26

### Añadido y corregido
* **Soporte bilingüe completo (Español / English):** selector de idioma nativo en el instalador de Windows (`Setup-ChemySQL-1.5.0.exe`), conmutador rápido `ES · EN` en la barra de estado y soporte de lenguaje natural y especificaciones estructuradas (`Table` / `Tabla`) en inglés y español en el motor Texto → Esquema.
* **Ejecución SQL atómica con `ROLLBACK` automático:** si una sentencia falla dentro de un script multi-sentencia, SQLite revierte todo el bloque (incluyendo `CREATE TABLE` previos) evitando dejar tablas a medias y errores falsos de `table already exists` al corregir y re-ejecutar.
* **Ejecutar selección sombreada:** sombrear una sentencia y pulsar `Ejecutar SQL` (`Ctrl+Enter`) ejecuta únicamente el fragmento seleccionado.
* **Inspector profesional ampliado y Pre-Análisis SQL en vivo:** propiedades globales de proyecto (`COLLATE`), Inspector de Tabla enriquecido (`Ver Datos`, `Copiar CREATE TABLE`, lista clicable de columnas), Inspector de Columna completo (`DEFAULT`, `CHECK`, `GENERATED ALWAYS AS`, PK compuestas, `INDEX`) y detección de sintaxis en tiempo real con salto directo a la línea exacta.
* **Diagnóstico detallado de errores SQL en el Inspector:** muestra la línea exacta del error, estado de `ROLLBACK`, causa probable, fragmento fallido y un botón **"Ir a la línea en el editor"**.
* **Corrección visual del panel izquierdo:** eliminado el desbordamiento horizontal de los botones `Cambiar Carpeta` y `Abrir .db` en paneles estrechos.

## [1.4.2] - 2026-11-25

### Añadido y mejorado
* **Autocompletado inline de línea completa (*Ghost Text*):** sugerencias deterministas contextuales basadas en el esquema activo y el script actual aceptables con `Tab` o `→`.
* **Menú de sugerencias sin recortes:** posicionamiento `fixed` en el viewport con volteo automático por encima de la línea activa cuando se escribe cerca del borde inferior.
* **Editor SQL más amplio y ergonómico:** línea activa centrada automáticamente con espacio libre inferior (*scroll beyond last line*), panel de Resultados compacto por defecto y divisor horizontal redimensionable.
* **Barra de Inferencia Sintáctica desplegable:** arranca plegada para maximizar el espacio de trabajo y se abre/pliega en un clic desde `Texto a Esquema` o `Plegar`.

## [1.4.1] - 2026-11-25

### Cambiado
* Rebranding completo del proyecto a **ChemySQL** (código, interfaz, emblema hexagonal molecular, icono multi-resolución, instalador Windows `Setup-ChemySQL-1.4.1.exe`, workflows de CI/Release y documentación).

## [1.4.0] - 2026-11-24

### Añadido
* Identidad completa **ChemySQL** con icono oficial multi-resolución (`16px`–`256px`) y barra de estado inferior tipo IDE.
* Sistema visual dual de nivel empresarial (**Tema Oscuro Grafito** y **Tema Claro Laboratorio**) con conmutador Sol/Luna y persistencia en `localStorage`.
* Soporte completo de **Claves Primarias Compuestas** en el Explorador de Datos (`UPDATE` / `DELETE` seguro por todas las columnas PK).
* **Migraciones SQLite reales** con reconstrucción transaccional de tabla preservando datos al modificar o eliminar columnas y políticas `ON DELETE`.
* **Paginación real** en resultados SQL y **exportación** de tablas/resultados a **CSV, JSON y SQL (`INSERT`)**.
* **Deshacer/Rehacer (Undo/Redo)** sobre el Contrato Maestro JSON (`Ctrl+Z` / `Ctrl+Y`) y modularización ES nativa del frontend (`frontend/modules/`).
* Escudo Anti-Desastres extendido a CTEs (`WITH ... DELETE/UPDATE`) y condiciones `OR 1=1`; soporte de `RIGHT`, `FULL OUTER` y `CROSS JOIN` en el Modo Tutor.
* Suite de pruebas automatizadas (`tests/test_chemysql.py`) y flujo CI de GitHub Actions.
* Arranque limpio 100 % en blanco sin bases de datos demo pre-cargadas.

### Seguridad y correcciones
* Restricción estricta de CORS a orígenes locales (`127.0.0.1` / `localhost`) y protección contra escritura arbitraria de archivos en `/api/files/save-sql`.
* Escapado seguro de identificadores SQL multi-dialecto (`quote_identifier`) en toda la capa de base de datos y transpilador.
* Introspección SQLite mejorada leyendo `sqlite_master.sql` para conservar `CHECK`, columnas `GENERATED ALWAYS AS` y longitudes `VARCHAR(n)`/`CHAR(n)`.
