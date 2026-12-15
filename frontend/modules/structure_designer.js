/**
 * Diseñador de Estructura y Creador de Tablas estilo phpMyAdmin para ChemySQL.
 * Permite crear nuevas tablas especificando nombre + N columnas en una rejilla tipo hoja de cálculo,
 * editar la estructura de tablas existentes, previsualizar el SQL resultante, guardar en borrador
 * o guardar y desplegar directamente en SQLite, y saltar en 1 clic a Examinar/Insertar datos.
 */

import { escapeHtml, showToast } from "./core.js";

const SQL_TYPES = [
    "INTEGER",
    "VARCHAR",
    "DECIMAL",
    "TEXT",
    "DATE",
    "DATETIME",
    "BOOLEAN",
    "CHAR",
    "FLOAT",
    "BLOB",
];

function sanitizeIdent(raw) {
    return String(raw || "")
        .trim()
        .replace(/\s+/g, "_")
        .replace(/[^a-zA-Z0-9_]/g, "");
}

function buildEmptyColumnRow(isFirstId = false) {
    if (isFirstId) {
        return {
            name: "id",
            data_type: "INTEGER",
            length: "",
            default_mode: "none",
            default_custom: "",
            nullable: false,
            index_type: "PRIMARY",
            auto_increment: true,
            fk_ref: "",
            on_delete: "RESTRICT",
            check_constraint: "",
            description: "Identificador único",
        };
    }
    return {
        name: "",
        data_type: "VARCHAR",
        length: "100",
        default_mode: "none",
        default_custom: "",
        nullable: true,
        index_type: "NONE",
        auto_increment: false,
        fk_ref: "",
        on_delete: "RESTRICT",
        check_constraint: "",
        description: "",
    };
}

export class StructureDesignerController {
    constructor(options = {}) {
        this.container = options.container;
        this.callbacks = options;
        this.contract = null;
        this.lang = "es";

        // mode: "overview" | "create" | "edit"
        this.mode = "overview";
        this.editingTableName = null;
        this.draftTableName = "";
        this.draftTableDesc = "";
        this.draftRows = [];
        this.showSqlPreview = false;
    }

    setContract(contract, lang = "es") {
        this.contract = contract;
        this.lang = lang === "en" ? "en" : "es";
        if (this.mode === "edit" && this.editingTableName) {
            const stillExists = (contract?.tables || []).some((t) => t.name === this.editingTableName);
            if (!stillExists) {
                this.mode = "overview";
                this.editingTableName = null;
            }
        }
        this.render();
    }

    openOverview() {
        this.mode = "overview";
        this.editingTableName = null;
        this.showSqlPreview = false;
        this.render();
    }

    openCreateTable(initialName = "", numCols = 4) {
        const count = Math.max(1, Math.min(30, parseInt(numCols, 10) || 4));
        this.mode = "create";
        this.editingTableName = null;
        this.draftTableName = sanitizeIdent(initialName);
        this.draftTableDesc = "";
        this.draftRows = [];
        for (let i = 0; i < count; i++) {
            this.draftRows.push(buildEmptyColumnRow(i === 0));
        }
        this.showSqlPreview = false;
        this.render();
    }

    openEditTable(tableName) {
        if (!this.contract) return;
        const tbl = (this.contract.tables || []).find((t) => t.name === tableName);
        if (!tbl) {
            this.openOverview();
            return;
        }
        this.mode = "edit";
        this.editingTableName = tbl.name;
        this.draftTableName = tbl.name;
        this.draftTableDesc = tbl.description || "";
        const idxSet = new Set(tbl.indexes || []);
        const relsByCol = new Map();
        (this.contract.relations || []).forEach((r) => {
            if (r.source_table === tbl.name) {
                relsByCol.set(r.source_column, r);
            }
        });

        this.draftRows = (tbl.columns || []).map((col) => {
            const rel = relsByCol.get(col.name);
            let baseType = String(col.data_type || "VARCHAR").toUpperCase();
            let lenStr = col.length ? String(col.length) : "";
            const mDec = baseType.match(/^([A-Z]+)\(([^)]+)\)$/);
            if (mDec) {
                baseType = mDec[1];
                lenStr = mDec[2];
            }
            if (!SQL_TYPES.includes(baseType)) baseType = "VARCHAR";

            let defMode = "none";
            let defCustom = "";
            if (col.default_value !== null && col.default_value !== undefined && String(col.default_value).trim() !== "") {
                const rawDef = String(col.default_value).trim();
                const upDef = rawDef.toUpperCase();
                if (upDef === "NULL") defMode = "NULL";
                else if (upDef === "CURRENT_TIMESTAMP") defMode = "CURRENT_TIMESTAMP";
                else {
                    defMode = "custom";
                    defCustom = rawDef.replace(/^'|'$/g, "");
                }
            }

            let idxType = "NONE";
            if (col.is_pk) idxType = "PRIMARY";
            else if (col.is_unique) idxType = "UNIQUE";
            else if (idxSet.has(col.name)) idxType = "INDEX";

            const fkRef =
                col.is_fk && col.fk_target_table
                    ? `${col.fk_target_table}.${col.fk_target_column || "id"}`
                    : rel
                    ? `${rel.target_table}.${rel.target_column || "id"}`
                    : "";

            return {
                name: col.name,
                data_type: baseType,
                length: lenStr,
                default_mode: defMode,
                default_custom: defCustom,
                nullable: Boolean(col.nullable) && !col.is_pk,
                index_type: idxType,
                auto_increment: Boolean(col.auto_increment),
                fk_ref: fkRef,
                on_delete: rel ? rel.on_delete || "RESTRICT" : "RESTRICT",
                check_constraint: col.check_constraint || "",
                description: col.description || "",
            };
        });

        if (this.draftRows.length === 0) {
            this.draftRows.push(buildEmptyColumnRow(true));
        }
        this.showSqlPreview = false;
        this.render();
    }

    _getAvailableFkTargets() {
        const targets = [];
        const tables = this.contract?.tables || [];
        tables.forEach((t) => {
            const pkCols = (t.columns || []).filter((c) => c.is_pk);
            const candidates = pkCols.length > 0 ? pkCols : (t.columns || []).slice(0, 1);
            candidates.forEach((c) => {
                targets.push({
                    value: `${t.name}.${c.name}`,
                    label: `${t.name}.${c.name} (${c.data_type})`,
                    table: t.name,
                    column: c.name,
                    data_type: c.data_type,
                    length: c.length || null,
                });
            });
        });
        return targets;
    }

    _syncRowsFromDOM() {
        if (!this.container) return;
        const nameInput = this.container.querySelector("#pma-table-name");
        const descInput = this.container.querySelector("#pma-table-desc");
        if (nameInput) this.draftTableName = nameInput.value;
        if (descInput) this.draftTableDesc = descInput.value;

        const trs = this.container.querySelectorAll("tr[data-col-row]");
        if (trs.length === 0) return;

        const nextRows = [];
        trs.forEach((tr) => {
            const idx = parseInt(tr.getAttribute("data-col-row"), 10);
            const prev = this.draftRows[idx] || buildEmptyColumnRow(false);
            nextRows.push({
                name: tr.querySelector(".pma-col-name")?.value ?? prev.name,
                data_type: tr.querySelector(".pma-col-type")?.value ?? prev.data_type,
                length: tr.querySelector(".pma-col-len")?.value ?? prev.length,
                default_mode: tr.querySelector(".pma-col-def-mode")?.value ?? prev.default_mode,
                default_custom: tr.querySelector(".pma-col-def-val")?.value ?? prev.default_custom,
                nullable: Boolean(tr.querySelector(".pma-col-null")?.checked),
                index_type: tr.querySelector(".pma-col-idx")?.value ?? prev.index_type,
                auto_increment: Boolean(tr.querySelector(".pma-col-ai")?.checked),
                fk_ref: tr.querySelector(".pma-col-fk")?.value ?? prev.fk_ref,
                on_delete: tr.querySelector(".pma-col-ondel")?.value ?? prev.on_delete,
                check_constraint: prev.check_constraint || "",
                description: prev.description || "",
            });
        });
        this.draftRows = nextRows;
    }

    _buildSqlPreview() {
        const tblName = sanitizeIdent(this.draftTableName) || "nueva_tabla";
        const validRows = this.draftRows.filter((r) => sanitizeIdent(r.name));
        if (validRows.length === 0) {
            return "-- Define al menos una columna con nombre para previsualizar el SQL.";
        }
        const pkCols = validRows.filter((r) => r.index_type === "PRIMARY").map((r) => sanitizeIdent(r.name));
        const isCompPk = pkCols.length > 1;
        const lines = [];
        const fks = [];
        const idxs = [];

        validRows.forEach((r) => {
            const cname = sanitizeIdent(r.name);
            let tStr = r.data_type;
            if ((tStr === "VARCHAR" || tStr === "CHAR") && r.length) {
                tStr = `${tStr}(${r.length})`;
            } else if (tStr === "DECIMAL") {
                tStr = r.length ? `DECIMAL(${r.length})` : "DECIMAL(10,2)";
            }

            if (r.index_type === "PRIMARY" && !isCompPk && r.auto_increment) {
                lines.push(`    ${cname} INTEGER PRIMARY KEY AUTOINCREMENT`);
            } else {
                const parts = [`    ${cname}`, tStr];
                if (!r.nullable || r.index_type === "PRIMARY") parts.push("NOT NULL");
                if (r.index_type === "PRIMARY" && !isCompPk) parts.push("PRIMARY KEY");
                if (r.index_type === "UNIQUE") parts.push("UNIQUE");
                if (r.default_mode === "NULL") parts.push("DEFAULT NULL");
                else if (r.default_mode === "CURRENT_TIMESTAMP") parts.push("DEFAULT CURRENT_TIMESTAMP");
                else if (r.default_mode === "custom" && r.default_custom.trim() !== "") {
                    const v = r.default_custom.trim();
                    parts.push(/^-?\d+(\.\d+)?$/.test(v) ? `DEFAULT ${v}` : `DEFAULT '${v.replace(/'/g, "''")}'`);
                }
                lines.push(parts.join(" "));
            }

            if (r.index_type === "INDEX") {
                idxs.push(`CREATE INDEX idx_${tblName}_${cname} ON ${tblName} (${cname});`);
            }
            if (r.fk_ref && r.fk_ref.includes(".")) {
                const [tTgt, cTgt] = r.fk_ref.split(".");
                fks.push(
                    `    CONSTRAINT FK_${tblName}_${cname} FOREIGN KEY (${cname}) REFERENCES ${tTgt}(${cTgt}) ON DELETE ${r.on_delete || "RESTRICT"} ON UPDATE CASCADE`
                );
            }
        });

        if (isCompPk) {
            lines.push(`    CONSTRAINT PK_${tblName} PRIMARY KEY (${pkCols.join(", ")})`);
        }
        const allBody = [...lines, ...fks].join(",\n");
        let sql = `CREATE TABLE ${tblName} (\n${allBody}\n);`;
        if (idxs.length > 0) {
            sql += "\n\n" + idxs.join("\n");
        }
        return sql;
    }

    async _commitTable(deployNow = true) {
        this._syncRowsFromDOM();
        if (!this.contract) return;
        const isEn = this.lang === "en";

        const cleanTblName = sanitizeIdent(this.draftTableName);
        if (!cleanTblName) {
            showToast(isEn ? "Enter a valid table name." : "Escribe un nombre de tabla válido.");
            return;
        }

        const existingOther = (this.contract.tables || []).find(
            (t) => t.name.toLowerCase() === cleanTblName.toLowerCase() && t.name !== this.editingTableName
        );
        if (existingOther) {
            showToast(
                isEn
                    ? `Table '${cleanTblName}' already exists in this database.`
                    : `Ya existe una tabla llamada '${cleanTblName}' en esta base de datos.`
            );
            return;
        }

        const validRows = this.draftRows.filter((r) => sanitizeIdent(r.name));
        if (validRows.length === 0) {
            showToast(isEn ? "Add at least one column with a name." : "Añade al menos una columna con nombre.");
            return;
        }

        const seenNames = new Set();
        const columns = [];
        const indexes = [];
        const newRelations = [];

        for (const r of validRows) {
            const cname = sanitizeIdent(r.name);
            if (seenNames.has(cname.toLowerCase())) {
                showToast(
                    isEn
                        ? `Duplicate column name '${cname}'.`
                        : `Nombre de columna duplicado: '${cname}'.`
                );
                return;
            }
            seenNames.add(cname.toLowerCase());

            let dataType = r.data_type || "VARCHAR";
            let lengthVal = null;
            if (dataType === "VARCHAR" || dataType === "CHAR") {
                const parsedLen = parseInt(r.length, 10);
                lengthVal = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : 100;
            } else if (dataType === "DECIMAL") {
                const decLen = String(r.length || "").trim();
                dataType = decLen && decLen.includes(",") ? `DECIMAL(${decLen})` : "DECIMAL(10,2)";
            }

            let defVal = null;
            if (r.default_mode === "NULL") defVal = "NULL";
            else if (r.default_mode === "CURRENT_TIMESTAMP") defVal = "CURRENT_TIMESTAMP";
            else if (r.default_mode === "custom" && r.default_custom.trim() !== "") {
                defVal = r.default_custom.trim();
            }

            const isPk = r.index_type === "PRIMARY";
            const isUq = r.index_type === "UNIQUE";
            const isFk = Boolean(r.fk_ref && r.fk_ref.includes("."));
            let fkTgtTbl = null;
            let fkTgtCol = null;
            if (isFk) {
                const [tTgt, cTgt] = r.fk_ref.split(".");
                fkTgtTbl = tTgt;
                fkTgtCol = cTgt || "id";
                newRelations.push({
                    id: `rel_${cleanTblName}_${cname}_${fkTgtTbl}`,
                    source_table: cleanTblName,
                    source_column: cname,
                    target_table: fkTgtTbl,
                    target_column: fkTgtCol,
                    cardinality: isUq ? "1:1" : "1:N",
                    on_delete: r.on_delete || "RESTRICT",
                    on_update: "CASCADE",
                    tutor_explanation: `Relación creada desde el diseñador de Estructura: '${cleanTblName}.${cname}' referencia a '${fkTgtTbl}.${fkTgtCol}'.`,
                });
            }

            if (r.index_type === "INDEX" || isFk) {
                if (!indexes.includes(cname)) indexes.push(cname);
            }

            columns.push({
                name: cname,
                data_type: dataType,
                length: lengthVal,
                nullable: isPk ? false : Boolean(r.nullable),
                default_value: defVal,
                is_pk: isPk,
                is_fk: isFk,
                is_unique: isUq,
                auto_increment: isPk && Boolean(r.auto_increment) && dataType === "INTEGER",
                check_constraint: r.check_constraint || null,
                fk_target_table: fkTgtTbl,
                fk_target_column: fkTgtCol,
                description: r.description || `Columna '${cname}' de ${cleanTblName}`,
                tutor_explanation: `Atributo '${cname}' (${dataType}) definido en el diseñador visual de tablas.`,
            });
        }

        const primaryKey = columns.filter((c) => c.is_pk).map((c) => c.name);
        if (primaryKey.length > 1) {
            columns.forEach((c) => {
                if (c.is_pk) c.auto_increment = false;
            });
        }

        const tblCount = (this.contract.tables || []).length;
        if (this.mode === "edit" && this.editingTableName) {
            const oldName = this.editingTableName;
            const targetTbl = (this.contract.tables || []).find((t) => t.name === oldName);
            if (targetTbl) {
                targetTbl.name = cleanTblName;
                targetTbl.description = this.draftTableDesc.trim() || targetTbl.description;
                targetTbl.columns = columns;
                targetTbl.primary_key = primaryKey;
                targetTbl.indexes = indexes;
            }
            // Actualizar referencias entrantes si se renombró la tabla
            if (oldName !== cleanTblName) {
                (this.contract.tables || []).forEach((otherT) => {
                    (otherT.columns || []).forEach((c) => {
                        if (c.fk_target_table === oldName) c.fk_target_table = cleanTblName;
                    });
                });
                (this.contract.relations || []).forEach((rel) => {
                    if (rel.target_table === oldName) rel.target_table = cleanTblName;
                });
            }
            // Reemplazar relaciones salientes de esta tabla
            this.contract.relations = (this.contract.relations || []).filter(
                (r) => r.source_table !== oldName && r.source_table !== cleanTblName
            );
            this.contract.relations.push(...newRelations);
        } else {
            this.contract.tables = this.contract.tables || [];
            this.contract.tables.push({
                name: cleanTblName,
                description: this.draftTableDesc.trim() || `Tabla '${cleanTblName}' creada en Estructura`,
                is_associative: false,
                is_historical: false,
                position_x: 60 + (tblCount % 3) * 320,
                position_y: 60 + Math.floor(tblCount / 3) * 260,
                primary_key: primaryKey,
                columns,
                indexes,
                tutor_explanation: `Tabla '${cleanTblName}' creada visualmente en la pestaña Estructura.`,
            });
            this.contract.relations = this.contract.relations || [];
            this.contract.relations.push(...newRelations);
        }

        this.mode = "edit";
        this.editingTableName = cleanTblName;

        if (this.callbacks.onSaveTable) {
            await this.callbacks.onSaveTable(this.contract, cleanTblName, deployNow);
        }
    }

    render() {
        if (!this.container) return;
        const isEn = this.lang === "en";
        if (!this.contract) {
            this.container.innerHTML = `<div class="pma-empty">${isEn ? "Select or create a database first." : "Selecciona o crea una base de datos primero."}</div>`;
            return;
        }

        const tables = this.contract.tables || [];
        const dbName = this.contract.db_name || "proyecto";

        // Barra superior estilo phpMyAdmin: Resumen BD + selector de tablas + Nueva Tabla
        const topBarHtml = `
            <div class="pma-toolbar">
                <div class="pma-toolbar-left">
                    <button type="button" class="btn-tool ${this.mode === "overview" ? "active-submode" : ""}" id="pma-btn-overview">
                        ${isEn ? "Database" : "Base de datos"}: <strong>${escapeHtml(dbName)}</strong> (${tables.length})
                    </button>
                    <button type="button" class="btn-primary-sm" id="pma-btn-new-table">
                        + ${isEn ? "New Table" : "Nueva Tabla"}
                    </button>
                    <button type="button" class="btn-tool" id="pma-btn-new-db" title="${isEn ? "Create a new empty database" : "Crear una nueva base de datos"}">
                        + ${isEn ? "New DB" : "Nueva BD"}
                    </button>
                </div>
                <div class="pma-toolbar-right">
                    ${
                        this.mode === "edit" && this.editingTableName
                            ? `
                        <button type="button" class="btn-tool" id="pma-btn-browse-table">${isEn ? "Browse Data" : "Examinar Datos"}</button>
                        <button type="button" class="btn-tool" id="pma-btn-insert-row">+ ${isEn ? "Insert Row" : "Insertar Fila"}</button>
                        <button type="button" class="btn-tool btn-tool-danger" id="pma-btn-drop-table">${isEn ? "Drop Table" : "Eliminar Tabla"}</button>
                    `
                            : ""
                    }
                </div>
            </div>
        `;

        if (this.mode === "overview") {
            this.container.innerHTML = `
                ${topBarHtml}
                <div class="pma-scroll-body">
                    <div class="pma-card">
                        <div class="pma-card-head">
                            <h3>${isEn ? "Tables in" : "Tablas en"} <code>${escapeHtml(dbName)}</code></h3>
                            <span class="sidebar-helper-text">${tables.length} ${isEn ? "table(s)" : "tabla(s)"}</span>
                        </div>
                        ${
                            tables.length === 0
                                ? `<p class="sidebar-helper-text" style="padding:12px 0;">${
                                      isEn
                                          ? "This database has no tables yet. Use the form below to create your first table."
                                          : "Esta base de datos todavía no tiene tablas. Usa el formulario de abajo para crear tu primera tabla."
                                  }</p>`
                                : `
                            <table class="pma-overview-table">
                                <thead>
                                    <tr>
                                        <th>${isEn ? "Table" : "Tabla"}</th>
                                        <th>${isEn ? "Columns" : "Columnas"}</th>
                                        <th>${isEn ? "Primary Key" : "Clave Primaria"}</th>
                                        <th>${isEn ? "Foreign Keys" : "Claves Foráneas"}</th>
                                        <th style="text-align:right;">${isEn ? "Actions" : "Acciones"}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${tables
                                        .map((t) => {
                                            const pks = (t.primary_key && t.primary_key.length ? t.primary_key : (t.columns || []).filter((c) => c.is_pk).map((c) => c.name)).join(", ") || "—";
                                            const fkCount = (t.columns || []).filter((c) => c.is_fk).length;
                                            return `
                                                <tr>
                                                    <td><strong>${escapeHtml(t.name)}</strong></td>
                                                    <td>${(t.columns || []).length}</td>
                                                    <td><code>${escapeHtml(pks)}</code></td>
                                                    <td>${fkCount}</td>
                                                    <td class="pma-overview-actions">
                                                        <button type="button" class="btn-xs" data-pma-browse="${escapeHtml(t.name)}">${isEn ? "Browse" : "Examinar"}</button>
                                                        <button type="button" class="btn-xs" data-pma-struct="${escapeHtml(t.name)}">${isEn ? "Structure" : "Estructura"}</button>
                                                        <button type="button" class="btn-xs" data-pma-insert="${escapeHtml(t.name)}">${isEn ? "Insert" : "Insertar"}</button>
                                                        <button type="button" class="btn-xs btn-xs-danger" data-pma-drop="${escapeHtml(t.name)}">${isEn ? "Drop" : "Eliminar"}</button>
                                                    </td>
                                                </tr>
                                            `;
                                        })
                                        .join("")}
                                </tbody>
                            </table>
                        `
                        }
                    </div>

                    <div class="pma-card pma-create-box">
                        <div class="pma-card-head">
                            <h3>${isEn ? "Create new table" : "Crear nueva tabla"}</h3>
                            <span class="sidebar-helper-text">${isEn ? "phpMyAdmin-style quick builder" : "Asistente rápido estilo phpMyAdmin"}</span>
                        </div>
                        <div class="pma-create-inline-form">
                            <label class="pma-field">
                                <span>${isEn ? "Table name" : "Nombre de la tabla"}</span>
                                <input id="pma-quick-tbl-name" type="text" class="control-input-sm" placeholder="${isEn ? "e.g. products" : "ej. productos"}">
                            </label>
                            <label class="pma-field pma-field-sm">
                                <span>${isEn ? "Number of columns" : "Número de columnas"}</span>
                                <input id="pma-quick-tbl-cols" type="number" min="1" max="30" value="4" class="control-input-sm">
                            </label>
                            <button type="button" id="pma-quick-tbl-go" class="btn-primary-sm" style="align-self:flex-end;">
                                ${isEn ? "Create" : "Crear"} &rarr;
                            </button>
                        </div>
                    </div>
                </div>
            `;
            this._bindOverviewEvents();
            return;
        }

        // Modo CREATE o EDIT: Rejilla de columnas estilo phpMyAdmin
        const fkTargets = this._getAvailableFkTargets();
        const rowsHtml = this.draftRows
            .map((r, i) => {
                const typeOpts = SQL_TYPES.map(
                    (t) => `<option value="${t}" ${r.data_type === t ? "selected" : ""}>${t}</option>`
                ).join("");
                const fkOpts = [
                    `<option value="">— ${isEn ? "None" : "Ninguna"} —</option>`,
                    ...fkTargets.map(
                        (t) =>
                            `<option value="${escapeHtml(t.value)}" ${r.fk_ref === t.value ? "selected" : ""}>${escapeHtml(
                                t.label
                            )}</option>`
                    ),
                ].join("");

                return `
                    <tr data-col-row="${i}">
                        <td>
                            <input type="text" class="pma-input pma-col-name" value="${escapeHtml(r.name)}" placeholder="${isEn ? "column_name" : "nombre_columna"}">
                        </td>
                        <td>
                            <select class="pma-select pma-col-type">${typeOpts}</select>
                        </td>
                        <td>
                            <input type="text" class="pma-input pma-input-sm pma-col-len" value="${escapeHtml(r.length)}" placeholder="100 / 10,2">
                        </td>
                        <td>
                            <div class="pma-def-wrap">
                                <select class="pma-select pma-col-def-mode">
                                    <option value="none" ${r.default_mode === "none" ? "selected" : ""}>${isEn ? "None" : "Ninguno"}</option>
                                    <option value="NULL" ${r.default_mode === "NULL" ? "selected" : ""}>NULL</option>
                                    <option value="CURRENT_TIMESTAMP" ${r.default_mode === "CURRENT_TIMESTAMP" ? "selected" : ""}>CURRENT_TIMESTAMP</option>
                                    <option value="custom" ${r.default_mode === "custom" ? "selected" : ""}>${isEn ? "Custom..." : "Valor..."}</option>
                                </select>
                                <input type="text" class="pma-input pma-col-def-val ${r.default_mode === "custom" ? "" : "hidden"}" value="${escapeHtml(r.default_custom)}" placeholder="${isEn ? "value" : "valor"}">
                            </div>
                        </td>
                        <td class="pma-center">
                            <input type="checkbox" class="pma-col-null" ${r.nullable ? "checked" : ""}>
                        </td>
                        <td>
                            <select class="pma-select pma-col-idx">
                                <option value="NONE" ${r.index_type === "NONE" ? "selected" : ""}>---</option>
                                <option value="PRIMARY" ${r.index_type === "PRIMARY" ? "selected" : ""}>PRIMARY</option>
                                <option value="UNIQUE" ${r.index_type === "UNIQUE" ? "selected" : ""}>UNIQUE</option>
                                <option value="INDEX" ${r.index_type === "INDEX" ? "selected" : ""}>INDEX</option>
                            </select>
                        </td>
                        <td class="pma-center">
                            <input type="checkbox" class="pma-col-ai" ${r.auto_increment ? "checked" : ""} title="AUTO_INCREMENT">
                        </td>
                        <td>
                            <div class="pma-fk-wrap">
                                <select class="pma-select pma-col-fk">${fkOpts}</select>
                                <select class="pma-select pma-col-ondel ${r.fk_ref ? "" : "hidden"}" title="ON DELETE">
                                    <option value="RESTRICT" ${r.on_delete === "RESTRICT" ? "selected" : ""}>RESTRICT</option>
                                    <option value="CASCADE" ${r.on_delete === "CASCADE" ? "selected" : ""}>CASCADE</option>
                                    <option value="SET NULL" ${r.on_delete === "SET NULL" ? "selected" : ""}>SET NULL</option>
                                </select>
                            </div>
                        </td>
                        <td class="pma-row-ops">
                            <button type="button" class="btn-xs" data-pma-move-up="${i}" title="${isEn ? "Move up" : "Subir"}">&uarr;</button>
                            <button type="button" class="btn-xs" data-pma-move-down="${i}" title="${isEn ? "Move down" : "Bajar"}">&darr;</button>
                            <button type="button" class="btn-xs btn-xs-danger" data-pma-del-row="${i}" title="${isEn ? "Remove column" : "Quitar columna"}">&times;</button>
                        </td>
                    </tr>
                `;
            })
            .join("");

        this.container.innerHTML = `
            ${topBarHtml}
            <div class="pma-scroll-body">
                <div class="pma-card">
                    <div class="pma-designer-header">
                        <label class="pma-field">
                            <span>${isEn ? "Table name" : "Nombre de la tabla"}</span>
                            <input id="pma-table-name" type="text" class="control-input-sm" value="${escapeHtml(this.draftTableName)}" placeholder="${isEn ? "e.g. customers" : "ej. clientes"}">
                        </label>
                        <label class="pma-field" style="flex:1.5;">
                            <span>${isEn ? "Description (optional)" : "Descripción (opcional)"}</span>
                            <input id="pma-table-desc" type="text" class="control-input-sm" value="${escapeHtml(this.draftTableDesc)}" placeholder="${isEn ? "Purpose of this table..." : "Propósito de esta tabla..."}">
                        </label>
                        <div class="pma-add-cols-cluster">
                            <span>${isEn ? "Add" : "Añadir"}</span>
                            <input id="pma-add-cols-count" type="number" min="1" max="20" value="1" class="control-input-sm" style="width:54px;">
                            <button type="button" id="pma-btn-add-cols" class="btn-tool">${isEn ? "column(s)" : "columna(s)"}</button>
                        </div>
                    </div>

                    <div class="pma-grid-wrap">
                        <table class="pma-grid-table">
                            <thead>
                                <tr>
                                    <th style="min-width:140px;">${isEn ? "Name" : "Nombre"}</th>
                                    <th style="min-width:110px;">${isEn ? "Type" : "Tipo"}</th>
                                    <th style="width:92px;">${isEn ? "Length/Val" : "Long./Val"}</th>
                                    <th style="min-width:135px;">${isEn ? "Default" : "Predeterminado"}</th>
                                    <th style="width:46px; text-align:center;">NULL</th>
                                    <th style="width:100px;">${isEn ? "Index" : "Índice"}</th>
                                    <th style="width:42px; text-align:center;" title="AUTO_INCREMENT">A_I</th>
                                    <th style="min-width:165px;">${isEn ? "Foreign Key (FK)" : "Clave Foránea (FK)"}</th>
                                    <th style="width:86px; text-align:right;"></th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rowsHtml}
                            </tbody>
                        </table>
                    </div>

                    ${
                        this.showSqlPreview
                            ? `<pre class="pma-sql-preview">${escapeHtml(this._buildSqlPreview())}</pre>`
                            : ""
                    }

                    <div class="pma-footer-actions">
                        <button type="button" id="pma-btn-preview-sql" class="btn-tool">
                            ${this.showSqlPreview ? (isEn ? "Hide SQL" : "Ocultar SQL") : (isEn ? "Preview SQL" : "Previsualizar SQL")}
                        </button>
                        <div style="display:flex; gap:8px;">
                            <button type="button" id="pma-btn-save-draft" class="btn-tool">
                                ${isEn ? "Save as Draft" : "Guardar Borrador"}
                            </button>
                            <button type="button" id="pma-btn-save-deploy" class="btn-primary-sm">
                                ${
                                    this.mode === "edit"
                                        ? isEn
                                            ? "Save & Deploy Changes"
                                            : "Guardar y Desplegar"
                                        : isEn
                                        ? "Create Table & Deploy"
                                        : "Crear Tabla y Desplegar"
                                }
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        this._bindDesignerEvents();
    }

    _bindCommonTopBar() {
        this.container.querySelector("#pma-btn-overview")?.addEventListener("click", () => this.openOverview());
        this.container.querySelector("#pma-btn-new-table")?.addEventListener("click", () => this.openCreateTable("", 4));
        this.container.querySelector("#pma-btn-new-db")?.addEventListener("click", () => {
            if (this.callbacks.onCreateDatabase) this.callbacks.onCreateDatabase();
        });
        this.container.querySelector("#pma-btn-browse-table")?.addEventListener("click", () => {
            if (this.editingTableName && this.callbacks.onBrowseTable) {
                this.callbacks.onBrowseTable(this.editingTableName);
            }
        });
        this.container.querySelector("#pma-btn-insert-row")?.addEventListener("click", () => {
            if (this.editingTableName && this.callbacks.onInsertRow) {
                this.callbacks.onInsertRow(this.editingTableName);
            }
        });
        this.container.querySelector("#pma-btn-drop-table")?.addEventListener("click", () => {
            if (this.editingTableName && this.callbacks.onDropTable) {
                this.callbacks.onDropTable(this.editingTableName);
            }
        });
    }

    _bindOverviewEvents() {
        this._bindCommonTopBar();
        this.container.querySelector("#pma-quick-tbl-go")?.addEventListener("click", () => {
            const nameVal = this.container.querySelector("#pma-quick-tbl-name")?.value || "";
            const colsVal = this.container.querySelector("#pma-quick-tbl-cols")?.value || "4";
            this.openCreateTable(nameVal, colsVal);
        });
        this.container.querySelector("#pma-quick-tbl-name")?.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                this.container.querySelector("#pma-quick-tbl-go")?.click();
            }
        });
        this.container.querySelectorAll("[data-pma-browse]").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (this.callbacks.onBrowseTable) this.callbacks.onBrowseTable(btn.getAttribute("data-pma-browse"));
            });
        });
        this.container.querySelectorAll("[data-pma-struct]").forEach((btn) => {
            btn.addEventListener("click", () => this.openEditTable(btn.getAttribute("data-pma-struct")));
        });
        this.container.querySelectorAll("[data-pma-insert]").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (this.callbacks.onInsertRow) this.callbacks.onInsertRow(btn.getAttribute("data-pma-insert"));
            });
        });
        this.container.querySelectorAll("[data-pma-drop]").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (this.callbacks.onDropTable) this.callbacks.onDropTable(btn.getAttribute("data-pma-drop"));
            });
        });
    }

    _bindDesignerEvents() {
        this._bindCommonTopBar();

        // Mostrar/ocultar input de valor predeterminado personalizado y ON DELETE de FK
        this.container.querySelectorAll("tr[data-col-row]").forEach((tr) => {
            const defMode = tr.querySelector(".pma-col-def-mode");
            const defVal = tr.querySelector(".pma-col-def-val");
            defMode?.addEventListener("change", () => {
                defVal?.classList.toggle("hidden", defMode.value !== "custom");
            });

            const fkSel = tr.querySelector(".pma-col-fk");
            const onDelSel = tr.querySelector(".pma-col-ondel");
            fkSel?.addEventListener("change", () => {
                onDelSel?.classList.toggle("hidden", !fkSel.value);
            });

            // Al marcar A_I -> asegurar INTEGER y PRIMARY automáticamente (igual que phpMyAdmin)
            const aiChk = tr.querySelector(".pma-col-ai");
            const idxSel = tr.querySelector(".pma-col-idx");
            const typeSel = tr.querySelector(".pma-col-type");
            const nullChk = tr.querySelector(".pma-col-null");
            aiChk?.addEventListener("change", () => {
                if (aiChk.checked) {
                    if (typeSel) typeSel.value = "INTEGER";
                    if (idxSel) idxSel.value = "PRIMARY";
                    if (nullChk) nullChk.checked = false;
                }
            });
        });

        this.container.querySelector("#pma-btn-add-cols")?.addEventListener("click", () => {
            this._syncRowsFromDOM();
            const n = Math.max(1, Math.min(20, parseInt(this.container.querySelector("#pma-add-cols-count")?.value || "1", 10)));
            for (let k = 0; k < n; k++) this.draftRows.push(buildEmptyColumnRow(false));
            this.render();
        });

        this.container.querySelectorAll("[data-pma-move-up]").forEach((btn) => {
            btn.addEventListener("click", () => {
                this._syncRowsFromDOM();
                const idx = parseInt(btn.getAttribute("data-pma-move-up"), 10);
                if (idx > 0) {
                    [this.draftRows[idx - 1], this.draftRows[idx]] = [this.draftRows[idx], this.draftRows[idx - 1]];
                    this.render();
                }
            });
        });

        this.container.querySelectorAll("[data-pma-move-down]").forEach((btn) => {
            btn.addEventListener("click", () => {
                this._syncRowsFromDOM();
                const idx = parseInt(btn.getAttribute("data-pma-move-down"), 10);
                if (idx < this.draftRows.length - 1) {
                    [this.draftRows[idx + 1], this.draftRows[idx]] = [this.draftRows[idx], this.draftRows[idx + 1]];
                    this.render();
                }
            });
        });

        this.container.querySelectorAll("[data-pma-del-row]").forEach((btn) => {
            btn.addEventListener("click", () => {
                this._syncRowsFromDOM();
                const idx = parseInt(btn.getAttribute("data-pma-del-row"), 10);
                if (this.draftRows.length <= 1) return;
                this.draftRows.splice(idx, 1);
                this.render();
            });
        });

        this.container.querySelector("#pma-btn-preview-sql")?.addEventListener("click", () => {
            this._syncRowsFromDOM();
            this.showSqlPreview = !this.showSqlPreview;
            this.render();
        });

        this.container.querySelector("#pma-btn-save-draft")?.addEventListener("click", () => {
            this._commitTable(false);
        });

        this.container.querySelector("#pma-btn-save-deploy")?.addEventListener("click", () => {
            this._commitTable(true);
        });
    }
}
