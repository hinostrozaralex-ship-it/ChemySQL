"""
Endpoints REST de SGBD-Smart (FastAPI).
Conecta el Frontend Web con el Motor NLP en español, el Contrato Maestro JSON,
el Auditor Proactivo, el Transpilador Multi-Dialecto, el Motor SQLite y el Modo Tutor.
"""

from __future__ import annotations
import json
import os
from pathlib import Path
import shutil
import sys
from typing import Any, Dict, Literal, Optional, Set
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse

from backend import APP_VERSION
from backend.core.db_engine import DatabaseEngine, SQLExecutionDetailError
from backend.core.nlp_parser import to_snake_case
from backend.core.schema_model import (
    AutoFixRequest,
    CellUpdateRequest,
    CloneProjectRequest,
    CreateIndexRequest,
    DeploySchemaRequest,
    ExportFullSQLRequest,
    ExportProjectRequest,
    ImportProjectRequest,
    ImportSQLRequest,
    MasterSchemaContract,
    MockDataRequest,
    NLPInferenceRequest,
    ParseDDLRequest,
    QueryDecomposeRequest,
    QueryExecutionRequest,
    RowInsertRequest,
    SaveDBAsRequest,
    SaveLayoutRequest,
    SaveProjectBundleRequest,
    SaveSQLRequest,
    WorkspaceSelectRequest,
)


if getattr(sys, "frozen", False):
    APP_USER_ROOT = Path.home() / "Documents" / "ChemySQL"
    WORKSPACES_DIR = APP_USER_ROOT / "workspaces"
    CONFIG_PATH = APP_USER_ROOT / "chemysql_config.json"
else:
    PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
    WORKSPACES_DIR = PROJECT_ROOT / "workspaces"
    CONFIG_PATH = PROJECT_ROOT / "chemysql_config.json"

engine = DatabaseEngine(WORKSPACES_DIR, config_path=CONFIG_PATH)
NATIVE_WINDOW: Any = None
STARTUP_FILE_PATH: Optional[str] = None
ALLOWED_SQL_PATHS: Set[Path] = set()
router = APIRouter(prefix="/api")


def _is_path_inside_dir(target: Path, base_dir: Path) -> bool:
    try:
        target.resolve().relative_to(base_dir.resolve())
        return True
    except ValueError:
        return False


def _is_allowed_sql_path(target: Path) -> bool:
    resolved = target.resolve()
    if resolved.suffix.lower() != ".sql":
        return False
    return resolved in ALLOWED_SQL_PATHS or _is_path_inside_dir(resolved, engine.workspaces_dir)


def _build_ddl_previews(contract: MasterSchemaContract) -> Dict[str, str]:
    return engine.transpiler.build_all_ddl_previews(contract)


def _detect_default_language() -> str:
    """Lee el idioma elegido en el instalador (language.txt) o configuración local ('es' por defecto)."""
    candidates = []
    if getattr(sys, "frozen", False):
        candidates.append(Path(sys.executable).resolve().parent / "language.txt")
        candidates.append(APP_USER_ROOT / "language.txt")
    else:
        candidates.append(PROJECT_ROOT / "language.txt")
    for p in candidates:
        if p.exists():
            val = p.read_text(encoding="utf-8", errors="ignore").strip().lower()
            if val.startswith("en"):
                return "en"
            if val.startswith("es"):
                return "es"
    return "es"


@router.get("/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "version": APP_VERSION,
        "service": "ChemySQL Deterministic Engine",
        "workspaces_dir": str(engine.workspaces_dir),
        "default_language": _detect_default_language(),
    }


@router.get("/databases")
def list_databases() -> Dict[str, Any]:
    return {
        "workspaces_dir": str(engine.workspaces_dir),
        "databases": engine.list_databases(),
        "challenges": engine.tutor.get_guided_challenges(),
    }


@router.post("/workspace/select")
def select_workspace_folder(payload: Optional[WorkspaceSelectRequest] = None) -> Dict[str, Any]:
    """Permite conectar SGBD-Smart a cualquier carpeta del PC mediante selector nativo o ruta explícita."""
    explicit_path = payload.path if payload else None
    chosen_path: Optional[str] = explicit_path.strip() if explicit_path else None

    if not chosen_path:
        if NATIVE_WINDOW is not None:
            try:
                import webview
                dialog_type = getattr(webview, "FileDialog", None)
                folder_mode = dialog_type.FOLDER if dialog_type else webview.FOLDER_DIALOG
                result = NATIVE_WINDOW.create_file_dialog(
                    folder_mode,
                    directory=str(engine.workspaces_dir),
                )
                if result and len(result) > 0:
                    chosen_path = str(result[0])
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"No se pudo abrir el selector de carpetas: {exc}") from exc
        else:
            raise HTTPException(
                status_code=400,
                detail="Proporciona una ruta de carpeta válida o ejecuta la aplicación en modo nativo de escritorio.",
            )

    if not chosen_path:
        return {
            "changed": False,
            "workspaces_dir": str(engine.workspaces_dir),
            "databases": engine.list_databases(),
        }

    try:
        new_dir = engine.set_workspaces_dir(Path(chosen_path))
        return {
            "changed": True,
            "workspaces_dir": str(new_dir),
            "databases": engine.list_databases(),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo conectar la carpeta '{chosen_path}': {exc}") from exc


@router.post("/workspace/open-folder")
def open_workspace_in_explorer() -> Dict[str, Any]:
    """Abre la carpeta de proyectos conectada directamente en el Explorador de Archivos del sistema."""
    try:
        import subprocess
        folder = engine.workspaces_dir
        folder.mkdir(parents=True, exist_ok=True)
        if hasattr(os, "startfile"):
            os.startfile(str(folder))  # type: ignore[attr-defined]
            return {"opened": True, "workspaces_dir": str(folder)}
        if sys.platform == "darwin":
            subprocess.Popen(["open", str(folder)])
            return {"opened": True, "workspaces_dir": str(folder)}
        if sys.platform.startswith("linux"):
            subprocess.Popen(["xdg-open", str(folder)])
            return {"opened": True, "workspaces_dir": str(folder)}
        return {"opened": False, "workspaces_dir": str(folder)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo abrir la carpeta en el explorador: {exc}") from exc


SQL_DUMP_EXTENSIONS = {
    ".sql",
    ".mysql",
    ".mariadb",
    ".pgsql",
    ".psql",
    ".postgres",
    ".tsql",
    ".mssql",
    ".sqlserver",
    ".ora",
    ".oracle",
    ".plsql",
    ".ddl",
    ".dml",
    ".dump",
    ".txt",
}
SQLITE_DB_EXTENSIONS = {".db", ".sqlite", ".sqlite3", ".db3", ".s3db", ".sl3"}


def _read_text_auto_encoding(file_path: Path) -> str:
    return _decode_text_bytes(file_path.read_bytes())


def _decode_text_bytes(raw_bytes: bytes) -> str:
    try:
        return raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw_bytes.decode("latin-1", errors="replace")


def _unwrap_compressed_payload(raw_bytes: bytes, filename: str, max_bytes: int = 50 * 1024 * 1024) -> tuple[bytes, str]:
    """Descomprime automáticamente archivos .sql.gz / .gz y .zip (con límite de seguridad contra zip-bombs)."""
    import gzip
    import io
    import zipfile

    # GZIP (ej. backup.sql.gz de phpMyAdmin / mysqldump / pg_dump)
    if raw_bytes.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(raw_bytes)) as gz:
            decompressed = gz.read(max_bytes + 1)
        if len(decompressed) > max_bytes:
            raise ValueError("El archivo comprimido .gz excede el tamaño máximo permitido (50 MB).")
        inner_name = filename[:-3] if filename.lower().endswith(".gz") else f"{filename}.sql"
        return decompressed, inner_name

    # ZIP (ej. export.zip que contiene uno o varios .sql / .db / .chemysql)
    if raw_bytes.startswith(b"PK\x03\x04"):
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            candidates = [
                info
                for info in zf.infolist()
                if not info.is_dir() and not Path(info.filename).name.startswith(".")
            ]
            if not candidates:
                raise ValueError("El archivo .zip no contiene ningún archivo importable.")
            preferred_exts = SQL_DUMP_EXTENSIONS | SQLITE_DB_EXTENSIONS | {".chemysql", ".json"}
            chosen = next(
                (info for info in candidates if Path(info.filename).suffix.lower() in preferred_exts),
                candidates[0],
            )
            if chosen.file_size > max_bytes:
                raise ValueError("El archivo dentro del .zip excede el tamaño máximo permitido (50 MB).")
            with zf.open(chosen) as fp:
                extracted = fp.read(max_bytes + 1)
            if len(extracted) > max_bytes:
                raise ValueError("El archivo dentro del .zip excede el tamaño máximo permitido (50 MB).")
            return extracted, Path(chosen.filename).name

    return raw_bytes, filename


def _import_raw_payload(raw_bytes: bytes, filename: str) -> Dict[str, Any]:
    """Importa bytes de cualquier archivo de BD (SQLite, .chemysql, volcado SQL o comprimido .gz/.zip)."""
    raw_bytes, effective_name = _unwrap_compressed_payload(raw_bytes, filename)
    ext = Path(effective_name).suffix.lower()
    raw_head = raw_bytes[:16]

    # 1. SQLite binario por cabecera mágica
    if raw_head.startswith(b"SQLite format 3\x00"):
        clean_stem = to_snake_case(Path(effective_name).stem) or "base_importada"
        dest_dir = engine._project_dir(clean_stem, ensure=True)
        dest_file = dest_dir / f"{clean_stem}.db"
        if dest_file.exists():
            engine._create_pre_migration_backup(clean_stem, dest_file, 1)
        dest_file.write_bytes(raw_bytes)
        meta_file = engine._meta_path(clean_stem)
        if meta_file.exists():
            meta_file.unlink()
        contract = engine.load_or_introspect_schema(clean_stem)
        first_table = contract.tables[0].name if contract.tables else ""
        table_list = ", ".join(t.name for t in contract.tables)
        starter_sql = (
            f"-- Base de datos SQLite importada: {effective_name}\n"
            f"-- Tablas disponibles: {table_list}\n\n"
            + (f"SELECT * FROM {first_table} LIMIT 20;\n" if first_table else "")
        )
        engine.save_project_bundle(contract, active_sql_script=starter_sql)
        return {
            "imported": True,
            "db_name": clean_stem,
            "detected_dialect": "sqlite",
            "table_count": len(contract.tables),
            "starter_sql": starter_sql,
            "source_kind": "sqlite",
            "workspaces_dir": str(engine.workspaces_dir),
            "databases": engine.list_databases(),
            "schema_contract": contract.model_dump(),
            "ddl_previews": _build_ddl_previews(contract),
            "history": engine.get_version_history(clean_stem),
        }

    # 2. Proyecto portable ChemySQL (.chemysql / .json)
    if ext in {".chemysql", ".json"}:
        raw_json = _decode_text_bytes(raw_bytes)
        res = engine.import_project_bundle(raw_json)
        res["workspaces_dir"] = str(engine.workspaces_dir)
        res["source_kind"] = "chemysql"
        return res

    # 3. Volcado SQL de cualquier motor (incluyendo texto sin extensión estándar)
    if ext in SQL_DUMP_EXTENSIONS or b"\x00" not in raw_head:
        raw_text = _decode_text_bytes(raw_bytes)
        stripped = raw_text.lstrip()
        if stripped.startswith("{"):
            try:
                parsed_json = json.loads(stripped)
                if isinstance(parsed_json, dict) and ("schema_contract" in parsed_json or "tables" in parsed_json):
                    res = engine.import_project_bundle(raw_text)
                    res["workspaces_dir"] = str(engine.workspaces_dir)
                    res["source_kind"] = "chemysql"
                    return res
            except Exception:
                pass
        res = engine.import_sql_dump(raw_text, filename=effective_name)
        res["workspaces_dir"] = str(engine.workspaces_dir)
        res["source_kind"] = "sql"
        return res

    raise ValueError(
        f"El archivo '{effective_name}' es binario y no corresponde a una base de datos SQLite válida."
    )


def _import_any_local_file(src_file: Path) -> Dict[str, Any]:
    """
    Despacha la importación universal de cualquier archivo de base de datos o volcado SQL
    (.sql, .mysql, .pgsql, .tsql, .ora, .ddl, .dump, .sql.gz, .zip, .db, .sqlite, .chemysql, etc.).
    """
    if not src_file.exists():
        raise FileNotFoundError(f"El archivo '{src_file}' no existe.")
    return _import_raw_payload(src_file.read_bytes(), src_file.name)


@router.get("/startup-file")
def consume_startup_file() -> Dict[str, Any]:
    """Si ChemySQL fue abierto desde Windows con un archivo (.sql / .db / .chemysql), lo importa una sola vez al arrancar."""
    global STARTUP_FILE_PATH
    if not STARTUP_FILE_PATH:
        return {"has_file": False}
    target = Path(STARTUP_FILE_PATH)
    STARTUP_FILE_PATH = None
    try:
        res = _import_any_local_file(target)
        res["has_file"] = True
        res["filename"] = target.name
        return res
    except Exception as exc:
        return {"has_file": True, "imported": False, "filename": target.name, "error": str(exc)}


@router.post("/workspace/import-sql")
def import_sql_dump_endpoint(payload: ImportSQLRequest) -> Dict[str, Any]:
    """Importa un volcado .sql / .mysql (MariaDB, XAMPP/phpMyAdmin, MySQL, PostgreSQL, SQL Server o SQLite)."""
    try:
        res = engine.import_sql_dump(
            sql_content=payload.sql_content,
            filename=payload.filename,
            db_name=payload.db_name,
        )
        res["workspaces_dir"] = str(engine.workspaces_dir)
        res["source_kind"] = "sql"
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al importar archivo SQL: {exc}") from exc


@router.post("/workspace/import-binary-db")
def import_binary_sqlite_db(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Importa un archivo binario (.db/.sqlite/.sqlite3) o comprimido (.sql.gz/.zip) recibido en base64."""
    import base64

    filename = str(payload.get("filename") or "base_importada.db")
    b64 = str(payload.get("content_base64") or "")
    if not b64:
        raise HTTPException(status_code=400, detail="Contenido binario vacío.")
    if len(b64) > 36 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="El archivo binario excede el límite máximo permitido (25 MB).")
    try:
        raw_bytes = base64.b64decode(b64.encode("ascii"))
        return _import_raw_payload(raw_bytes, filename)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al importar archivo: {exc}") from exc


@router.post("/workspace/import-db")
def import_existing_sqlite_db() -> Dict[str, Any]:
    """Abre cualquier base de datos o volcado (.sql, .mysql, .db, .sqlite, .sqlite3, .chemysql) desde el PC."""
    if NATIVE_WINDOW is None:
        return {"imported": False, "requires_web_upload": True, "databases": engine.list_databases()}

    try:
        import webview
        dialog_type = getattr(webview, "FileDialog", None)
        open_mode = dialog_type.OPEN if dialog_type else webview.OPEN_DIALOG
        result = NATIVE_WINDOW.create_file_dialog(
            open_mode,
            directory=str(engine.workspaces_dir),
            allow_multiple=False,
            file_types=(
                "Cualquier BD o Volcado SQL (*.sql;*.mysql;*.mariadb;*.pgsql;*.psql;*.tsql;*.mssql;*.ora;*.plsql;*.ddl;*.dump;*.gz;*.zip;*.db;*.sqlite;*.sqlite3;*.db3;*.s3db;*.chemysql)",
                "Volcados SQL y Comprimidos (*.sql;*.mysql;*.mariadb;*.pgsql;*.psql;*.tsql;*.mssql;*.ora;*.plsql;*.ddl;*.dump;*.gz;*.zip)",
                "Bases de datos SQLite (*.db;*.sqlite;*.sqlite3;*.db3;*.s3db;*.sl3)",
                "Proyectos ChemySQL (*.chemysql;*.json)",
                "Todos los archivos (*.*)",
            ),
        )
        if not result or len(result) == 0:
            return {"imported": False, "databases": engine.list_databases()}

        src_file = Path(str(result[0]))
        return _import_any_local_file(src_file)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al importar base de datos: {exc}") from exc


@router.post("/files/open-sql")
def open_sql_script_file() -> Dict[str, Any]:
    """Abre un archivo de script .sql desde cualquier carpeta del PC mediante el diálogo nativo."""
    if NATIVE_WINDOW is None:
        raise HTTPException(status_code=400, detail="Diálogo nativo disponible en la aplicación de escritorio.")
    try:
        import webview
        dialog_type = getattr(webview, "FileDialog", None)
        open_mode = dialog_type.OPEN if dialog_type else webview.OPEN_DIALOG
        result = NATIVE_WINDOW.create_file_dialog(
            open_mode,
            directory=str(engine.workspaces_dir),
            allow_multiple=False,
            file_types=("Scripts SQL (*.sql)", "Archivos de texto (*.txt)", "Todos los archivos (*.*)"),
        )
        if not result or len(result) == 0:
            return {"opened": False}
        file_path = Path(str(result[0])).resolve()
        if file_path.suffix.lower() == ".sql":
            ALLOWED_SQL_PATHS.add(file_path)
        content = file_path.read_text(encoding="utf-8", errors="replace")
        return {
            "opened": True,
            "filename": file_path.name,
            "path": str(file_path),
            "content": content,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al abrir script SQL: {exc}") from exc


@router.post("/files/save-sql")
def save_sql_script_file(payload: SaveSQLRequest) -> Dict[str, Any]:
    """Crea o guarda un archivo .sql en la carpeta elegida por el usuario."""
    content = payload.content
    existing_path = payload.path
    save_as = payload.save_as
    raw_name = Path(payload.filename or "script_sql.sql").name
    suggested_name = raw_name if raw_name.lower().endswith(".sql") else f"{raw_name}.sql"

    target_path: Optional[Path] = None
    if existing_path and not save_as:
        candidate = Path(existing_path).resolve()
        if not _is_allowed_sql_path(candidate):
            raise HTTPException(
                status_code=403,
                detail="Ruta no autorizada para escritura directa. Usa 'Guardar como...' o guarda un archivo .sql dentro de la carpeta del proyecto.",
            )
        target_path = candidate
    else:
        if NATIVE_WINDOW is not None:
            try:
                import webview
                dialog_type = getattr(webview, "FileDialog", None)
                save_mode = dialog_type.SAVE if dialog_type else webview.SAVE_DIALOG
                result = NATIVE_WINDOW.create_file_dialog(
                    save_mode,
                    directory=str(engine.workspaces_dir),
                    save_filename=suggested_name,
                    file_types=("Scripts SQL (*.sql)", "Todos los archivos (*.*)"),
                )
                if not result:
                    return {"saved": False}
                chosen = result[0] if isinstance(result, (list, tuple)) else result
                if not chosen:
                    return {"saved": False}
                target_path = Path(str(chosen)).resolve()
                if target_path.suffix == "":
                    target_path = target_path.with_suffix(".sql")
                ALLOWED_SQL_PATHS.add(target_path)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"No se pudo abrir el diálogo Guardar Como: {exc}") from exc
        else:
            target_path = (engine.workspaces_dir / suggested_name).resolve()

    try:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_text(content, encoding="utf-8")
        return {
            "saved": True,
            "filename": target_path.name,
            "path": str(target_path),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo guardar el archivo SQL: {exc}") from exc


@router.post("/files/save-db-as")
def save_database_copy_as(payload: SaveDBAsRequest) -> Dict[str, Any]:
    """Exporta o guarda una copia del archivo .db activo en la carpeta que elija el usuario."""
    db_name = to_snake_case(payload.db_name)
    if not db_name:
        raise HTTPException(status_code=400, detail="Indica una base de datos válida.")
    src_db = engine._db_path(db_name)
    if not src_db.exists():
        raise HTTPException(status_code=400, detail=f"La base de datos '{db_name}.db' aún no ha sido desplegada.")
    if NATIVE_WINDOW is None:
        raise HTTPException(status_code=400, detail="Diálogo Guardar Como disponible en la aplicación de escritorio.")
    try:
        import webview
        dialog_type = getattr(webview, "FileDialog", None)
        save_mode = dialog_type.SAVE if dialog_type else webview.SAVE_DIALOG
        result = NATIVE_WINDOW.create_file_dialog(
            save_mode,
            directory=str(engine.workspaces_dir),
            save_filename=f"{db_name}.db",
            file_types=("Base de datos SQLite (*.db)", "Todos los archivos (*.*)"),
        )
        if not result:
            return {"saved": False}
        chosen = result[0] if isinstance(result, (list, tuple)) else result
        if not chosen:
            return {"saved": False}
        dest = Path(str(chosen))
        if dest.suffix == "":
            dest = dest.with_suffix(".db")
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_db, dest)
        return {"saved": True, "filename": dest.name, "path": str(dest)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo guardar la copia .db: {exc}") from exc


@router.post("/files/save-project")
def save_portable_project_file(payload: ExportProjectRequest) -> Dict[str, Any]:
    """Exporta o guarda un archivo de proyecto portable .chemysql (Contrato + Maquetación + Historial + .db opcional)."""
    try:
        bundle_info = engine.export_project_bundle(
            contract=payload.schema_contract,
            include_data=payload.include_data,
        )
        if NATIVE_WINDOW is not None:
            import webview
            dialog_type = getattr(webview, "FileDialog", None)
            save_mode = dialog_type.SAVE if dialog_type else webview.SAVE_DIALOG
            result = NATIVE_WINDOW.create_file_dialog(
                save_mode,
                directory=str(engine.workspaces_dir),
                save_filename=bundle_info["filename"],
                file_types=("Proyecto ChemySQL (*.chemysql)", "JSON (*.json)", "Todos los archivos (*.*)"),
            )
            if not result:
                return {"saved": False}
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            if not chosen:
                return {"saved": False}
            dest = Path(str(chosen))
            if dest.suffix == "":
                dest = dest.with_suffix(".chemysql")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(bundle_info["content"], encoding="utf-8")
            return {
                "saved": True,
                "filename": dest.name,
                "path": str(dest),
                "has_embedded_db": bundle_info["has_embedded_db"],
            }
        return {
            "saved": False,
            "web_download": True,
            "filename": bundle_info["filename"],
            "mime_type": bundle_info["mime_type"],
            "content": bundle_info["content"],
            "has_embedded_db": bundle_info["has_embedded_db"],
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo exportar el proyecto .chemysql: {exc}") from exc


@router.post("/files/open-project")
def open_portable_project_file(payload: Optional[ImportProjectRequest] = None) -> Dict[str, Any]:
    """Abre e importa un archivo de proyecto portable .chemysql desde cualquier carpeta del PC o subida web."""
    try:
        raw_content: Optional[str] = payload.bundle_content if payload else None
        source_path: Optional[str] = None
        if not raw_content:
            if NATIVE_WINDOW is None:
                return {"imported": False, "requires_web_upload": True}
            import webview
            dialog_type = getattr(webview, "FileDialog", None)
            open_mode = dialog_type.OPEN if dialog_type else webview.OPEN_DIALOG
            result = NATIVE_WINDOW.create_file_dialog(
                open_mode,
                directory=str(engine.workspaces_dir),
                allow_multiple=False,
                file_types=("Proyectos ChemySQL (*.chemysql;*.json)", "Todos los archivos (*.*)"),
            )
            if not result or len(result) == 0:
                return {"imported": False}
            src_file = Path(str(result[0]))
            if not src_file.exists():
                raise FileNotFoundError(f"El archivo '{src_file}' no existe.")
            raw_content = src_file.read_text(encoding="utf-8")
            source_path = str(src_file)

        imported_res = engine.import_project_bundle(raw_content)
        imported_res["source_path"] = source_path
        return imported_res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al abrir proyecto .chemysql: {exc}") from exc


@router.post("/projects/save")
def save_project_bundle_endpoint(req: SaveProjectBundleRequest) -> Dict[str, Any]:
    """Guarda en <workspaces_dir>/<proyecto>/ el paquete completo (.chemysql, .mysql, .sql, _script.sql, _chen.png, _er.png)."""
    try:
        result = engine.save_project_bundle(
            contract=req.schema_contract,
            active_sql_script=req.active_sql_script,
            chen_png_base64=req.chen_png_base64,
            er_png_base64=req.er_png_base64,
        )
        result["databases"] = engine.list_databases()
        return result
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al guardar la carpeta del proyecto: {exc}") from exc


@router.post("/projects/clone")
def clone_project_endpoint(req: CloneProjectRequest) -> Dict[str, Any]:
    """Crea una nueva versión 100% independiente de un proyecto existente en su propia carpeta."""
    try:
        return engine.clone_project(
            source_db_name=req.source_db_name,
            new_db_name=req.new_db_name,
            new_title=req.new_title,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al clonar el proyecto: {exc}") from exc


@router.post("/schema/save-layout")
def save_visual_layout_endpoint(payload: SaveLayoutRequest) -> Dict[str, Any]:
    """Guarda silenciosamente posiciones X/Y del Lienzo ER y maquetación de Chen/Tablas en .schema.json."""
    try:
        return engine.save_schema_layout(payload.schema_contract)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/databases/{db_name}")
def get_database_schema(db_name: str) -> Dict[str, Any]:
    try:
        contract = engine.load_or_introspect_schema(db_name)
        return {
            "schema_contract": contract.model_dump(),
            "ddl_previews": _build_ddl_previews(contract),
            "history": engine.get_version_history(db_name),
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/databases/{db_name}")
def delete_database_project(db_name: str) -> Dict[str, Any]:
    try:
        return engine.delete_database(db_name)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No se pudo eliminar el proyecto '{db_name}': {exc}") from exc


@router.post("/nlp/infer")
def infer_schema_from_text(req: NLPInferenceRequest) -> Dict[str, Any]:
    try:
        contract = engine.nlp.parse_text_to_schema(
            text=req.text,
            db_name=req.db_name,
            dialect=req.dialect,
            strict_mode=req.strict_mode,
            preserve_db_name=req.preserve_db_name,
            natural_pk=req.natural_pk,
        )
        engine.auditor.audit_schema(contract)
        return {
            "schema_contract": contract.model_dump(),
            "ddl_previews": _build_ddl_previews(contract),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al procesar la descripción: {exc}") from exc


@router.post("/schema/audit")
def audit_and_transpile_schema(contract: MasterSchemaContract) -> Dict[str, Any]:
    try:
        engine.auditor.audit_schema(contract)
        return {
            "schema_contract": contract.model_dump(),
            "ddl_previews": _build_ddl_previews(contract),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error en auditoría del esquema: {exc}") from exc


@router.post("/schema/audit/fix-all")
def apply_all_safe_audit_fixes(contract: MasterSchemaContract) -> Dict[str, Any]:
    """Aplica en un clic todas las correcciones seguras no destructivas del Auditor."""
    try:
        updated_contract, count, details = engine.auditor.apply_all_safe_fixes(contract)
        return {
            "fixed_count": count,
            "details": details,
            "summary": f"Se aplicaron {count} corrección(es) automática(s) seguras al esquema.",
            "schema_contract": updated_contract.model_dump(),
            "ddl_previews": _build_ddl_previews(updated_contract),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al aplicar correcciones automáticas: {exc}") from exc


@router.post("/schema/parse-ddl")
def parse_edited_ddl_to_schema(payload: ParseDDLRequest) -> Dict[str, Any]:
    """Convierte código DDL editado manualmente por el usuario de vuelta al Contrato Maestro JSON y Lienzo ER."""
    sql_text = payload.sql.strip()
    if not sql_text:
        raise HTTPException(status_code=400, detail="El código DDL está vacío.")
    base_contract = payload.schema_contract
    try:
        updated_contract = engine.transpiler.parse_ddl_to_contract(sql_text, base_contract=base_contract)
        engine.auditor.audit_schema(updated_contract)
        return {
            "schema_contract": updated_contract.model_dump(),
            "ddl_previews": _build_ddl_previews(updated_contract),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error de sintaxis en el DDL editado: {exc}") from exc


@router.post("/schema/export-sql")
def export_full_database_sql_endpoint(payload: ExportFullSQLRequest) -> Dict[str, Any]:
    """Genera un script .sql completo (DDL transpilado + INSERT en orden topológico si existen datos)."""
    try:
        return engine.export_full_database_sql(
            contract=payload.schema_contract,
            dialect=payload.dialect,
            include_data=payload.include_data,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al exportar script SQL completo: {exc}") from exc


@router.post("/schema/autofix")
def apply_auditor_autofix(req: AutoFixRequest) -> Dict[str, Any]:
    try:
        updated_contract, summary = engine.auditor.apply_auto_fix(req.schema_contract, req.alert_id)
        return {
            "summary": summary,
            "schema_contract": updated_contract.model_dump(),
            "ddl_previews": _build_ddl_previews(updated_contract),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/schema/deploy")
def approve_and_deploy_schema(req: DeploySchemaRequest) -> Dict[str, Any]:
    try:
        result = engine.deploy_schema(
            contract=req.schema_contract,
            populate_mock_data=req.populate_mock_data,
            mock_rows_per_table=req.mock_rows_per_table,
            confirmed_destructive=req.confirmed_destructive_migration,
        )
        if result.get("requires_migration_confirmation"):
            return result
        deployed_contract = MasterSchemaContract.model_validate(result["schema_contract"])
        result["ddl_previews"] = _build_ddl_previews(deployed_contract)
        result["history"] = engine.get_version_history(deployed_contract.db_name)
        result["databases"] = engine.list_databases()
        return result
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/databases/{db_name}/history")
def get_schema_version_history(db_name: str) -> Dict[str, Any]:
    return {
        "db_name": db_name,
        "history": engine.get_version_history(db_name),
    }


@router.post("/databases/{db_name}/mock")
def generate_database_mock_data(db_name: str, req: MockDataRequest) -> Dict[str, Any]:
    try:
        result = engine.generate_mock_data(db_name, rows_per_table=req.rows_per_table)
        result["databases"] = engine.list_databases()
        return result
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/databases/{db_name}/tables/{table_name}/rows")
def get_table_rows(
    db_name: str,
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    search: str = Query(default=""),
) -> Dict[str, Any]:
    try:
        return engine.get_table_rows(db_name, table_name, page=page, page_size=page_size, search=search)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/databases/{db_name}/tables/{table_name}/export")
def export_table_rows(
    db_name: str,
    table_name: str,
    fmt: Literal["csv", "json", "sql"] = Query(default="csv"),
) -> Dict[str, Any]:
    try:
        return engine.export_table_data(db_name, table_name, fmt=fmt)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al exportar tabla '{table_name}': {exc}") from exc


@router.get("/databases/{db_name}/fk-preview")
def get_foreign_key_preview(
    db_name: str,
    target_table: str = Query(...),
    target_column: str = Query(default="id"),
    value: str = Query(...),
) -> Dict[str, Any]:
    try:
        return engine.get_fk_parent_record(db_name, target_table, target_column, value)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/explorer/cell")
def update_explorer_cell(req: CellUpdateRequest) -> Dict[str, Any]:
    try:
        return engine.update_cell(
            db_name=req.db_name,
            table_name=req.table_name,
            pk_column=req.pk_column,
            pk_value=req.pk_value,
            pk_values=req.pk_values,
            target_column=req.target_column,
            new_value=req.new_value,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Violación de integridad o tipo al actualizar: {exc}") from exc


@router.post("/explorer/row")
def insert_explorer_row(req: RowInsertRequest) -> Dict[str, Any]:
    try:
        return engine.insert_row(req.db_name, req.table_name, req.values)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al insertar registro: {exc}") from exc


@router.delete("/explorer/row")
def delete_explorer_row(
    db_name: str = Query(...),
    table_name: str = Query(...),
    pk_column: Optional[str] = Query(default="id"),
    pk_value: Optional[str] = Query(default=None),
    pk_values: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    try:
        parsed_pk_values: Optional[Dict[str, Any]] = None
        if pk_values:
            raw_parsed = json.loads(pk_values)
            if not isinstance(raw_parsed, dict) or not raw_parsed:
                raise ValueError("El parámetro pk_values debe ser un objeto JSON no vacío.")
            parsed_pk_values = raw_parsed
        return engine.delete_row(
            db_name=db_name,
            table_name=table_name,
            pk_column=pk_column,
            pk_value=pk_value,
            pk_values=parsed_pk_values,
        )
    except Exception as exc:
        raw_msg = str(exc)
        if "FOREIGN KEY constraint failed" in raw_msg:
            detail = (
                f"Restricción de integridad referencial al eliminar (existen registros hijos dependientes): {raw_msg}"
            )
        else:
            detail = f"Error al eliminar registro: {raw_msg}"
        raise HTTPException(status_code=400, detail=detail) from exc


@router.post("/query/execute")
def execute_sql_query(req: QueryExecutionRequest) -> Any:
    try:
        return engine.execute_query(
            db_name=req.db_name,
            sql=req.sql,
            confirmed_dangerous=req.confirmed_dangerous,
            allow_db_switch=req.allow_db_switch,
            update_mode=req.update_mode,
            page=req.page,
            page_size=req.page_size,
        )
    except SQLExecutionDetailError as exc:
        return JSONResponse(
            status_code=400,
            content={"detail": exc.message, "sql_error": exc.to_dict()},
        )
    except Exception as exc:
        raw_msg = str(exc)
        if "FOREIGN KEY constraint failed" in raw_msg:
            detail = (
                "Integridad Referencial Protegida (ON DELETE RESTRICT): SQLite bloqueó la operación porque existen "
                "registros dependientes en otras tablas que apuntan a estas filas. Elimina primero los registros hijos "
                "o utiliza borrado lógico (ej. UPDATE tabla SET activo = 0 WHERE id = 1)."
            )
        elif "UNIQUE constraint failed" in raw_msg:
            detail = f"Restricción UNIQUE violada: ya existe un registro con el mismo valor único ({raw_msg})."
        elif "NOT NULL constraint failed" in raw_msg:
            detail = f"Restricción NOT NULL violada: falta un valor obligatorio ({raw_msg})."
        elif "no such table" in raw_msg:
            detail = (
                f"La tabla indicada aún no existe en disco ({raw_msg}). "
                "Si estás trabajando sobre un boceto nuevo, pulsa 'Aprobar y Desplegar' primero."
            )
        else:
            detail = f"Error SQL: {raw_msg}"
        raise HTTPException(status_code=400, detail=detail) from exc


@router.post("/query/decompose")
def decompose_sql_for_tutor(payload: QueryDecomposeRequest) -> Dict[str, Any]:
    return engine.tutor.decompose_sql_query(payload.sql)


@router.post("/index/create")
def create_index_endpoint(req: CreateIndexRequest) -> Dict[str, Any]:
    try:
        res = engine.create_index_direct(
            db_name=req.db_name,
            table_name=req.table_name,
            column_name=req.column_name,
            schema_contract=req.schema_contract,
        )
        updated_contract = MasterSchemaContract.model_validate(res["schema_contract"])
        res["ddl_previews"] = _build_ddl_previews(updated_contract)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/tutor/challenges")
def get_tutor_challenges() -> Dict[str, Any]:
    return {"challenges": engine.tutor.get_guided_challenges()}
