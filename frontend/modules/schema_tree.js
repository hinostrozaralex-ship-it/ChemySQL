/**
 * Navegador en Árbol de Esquemas estilo MySQL Workbench (SCHEMAS Navigator).
 * Permite desplegar cualquier base de datos local -> Tablas -> Columnas / Índices / Claves Foráneas
 * y Vistas, con filtro en tiempo real y accesos rápidos a Estructura (phpMyAdmin), Datos y SQL.
 */

import { escapeHtml } from "./core.js";

export class SchemaTreeController {
    constructor(options = {}) {
        this.container = options.container;
        this.filterInput = options.filterInput;
        this.refreshBtn = options.refreshBtn;
        this.countBadge = options.countBadge;
        this.callbacks = options;

        this.expandedDbs = new Set();
        this.expandedSections = new Set();
        this.expandedTables = new Set();
        this.expandedSubfolders = new Set();
        this.schemaCache = new Map();
        this.loadingDbs = new Set();
        this.filterText = "";

        this._lastDatabases = [];
        this._lastContract = null;
        this._lastLang = "es";

        this._bindHeaderControls();
    }

    _bindHeaderControls() {
        if (this.filterInput) {
            this.filterInput.addEventListener("input", () => {
                this.filterText = (this.filterInput.value || "").trim().toLowerCase();
                this.render(this._lastDatabases, this._lastContract, this._lastLang);
            });
        }
        if (this.refreshBtn) {
            this.refreshBtn.addEventListener("click", () => {
                this.schemaCache.clear();
                if (this.callbacks.onRefresh) {
                    this.callbacks.onRefresh();
                }
            });
        }
    }

    invalidateCache(dbName = null) {
        if (dbName) {
            this.schemaCache.delete(dbName);
        } else {
            this.schemaCache.clear();
        }
    }

    expandActiveDb(dbName) {
        if (!dbName) return;
        this.expandedDbs.add(dbName);
        this.expandedSections.add(`${dbName}:tables`);
    }

    _getContractForDb(dbName) {
        if (this._lastContract && this._lastContract.db_name === dbName) {
            return this._lastContract;
        }
        return this.schemaCache.get(dbName) || null;
    }

    async _toggleDbExpand(dbName) {
        if (this.expandedDbs.has(dbName)) {
            this.expandedDbs.delete(dbName);
            this.render(this._lastDatabases, this._lastContract, this._lastLang);
            return;
        }
        this.expandedDbs.add(dbName);
        this.expandedSections.add(`${dbName}:tables`);

        if (!this._getContractForDb(dbName) && this.callbacks.onFetchDbSchema && !this.loadingDbs.has(dbName)) {
            this.loadingDbs.add(dbName);
            this.render(this._lastDatabases, this._lastContract, this._lastLang);
            try {
                const fetched = await this.callbacks.onFetchDbSchema(dbName);
                if (fetched) {
                    this.schemaCache.set(dbName, fetched);
                }
            } catch (_err) {
                // Silencioso; se mostrará vacío si falla
            } finally {
                this.loadingDbs.delete(dbName);
            }
        }
        this.render(this._lastDatabases, this._lastContract, this._lastLang);
    }

    _chevronSvg(isOpen) {
        return `<svg class="tree-chevron ${isOpen ? "open" : ""}" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="9 6 15 12 9 18"></polyline></svg>`;
    }

    render(databases = [], activeContract = null, lang = "es") {
        if (!this.container) return;
        this._lastDatabases = Array.isArray(databases) ? databases : [];
        this._lastContract = activeContract;
        this._lastLang = lang === "en" ? "en" : "es";
        const isEn = this._lastLang === "en";

        if (activeContract && activeContract.db_name) {
            this.schemaCache.set(activeContract.db_name, activeContract);
            if (this.expandedDbs.size === 0) {
                this.expandedDbs.add(activeContract.db_name);
                this.expandedSections.add(`${activeContract.db_name}:tables`);
            }
        }

        const isActiveUnsavedDraft =
            activeContract &&
            !activeContract.is_deployed &&
            !this._lastDatabases.some((d) => d.db_name === activeContract.db_name);

        const allDbs = [];
        if (isActiveUnsavedDraft) {
            allDbs.push({
                db_name: activeContract.db_name,
                title: activeContract.title || activeContract.db_name,
                table_count: (activeContract.tables || []).length,
                is_draft: true,
            });
        }
        this._lastDatabases.forEach((d) => allDbs.push(d));

        if (this.countBadge) {
            this.countBadge.textContent = String(allDbs.length);
        }

        const q = this.filterText;
        const filteredDbs = allDbs.filter((db) => {
            if (!q) return true;
            if ((db.db_name || "").toLowerCase().includes(q) || (db.title || "").toLowerCase().includes(q)) {
                return true;
            }
            const c = this._getContractForDb(db.db_name);
            if (!c) return false;
            const matchTbl = (c.tables || []).some(
                (t) =>
                    t.name.toLowerCase().includes(q) ||
                    (t.columns || []).some((col) => col.name.toLowerCase().includes(q))
            );
            const matchVw = (c.views || []).some((v) => v.name.toLowerCase().includes(q));
            return matchTbl || matchVw;
        });

        if (filteredDbs.length === 0) {
            this.container.innerHTML = `<div class="sidebar-helper-text" style="padding:10px 6px;">${
                q
                    ? isEn
                        ? "No matching objects found."
                        : "Sin objetos coincidentes con el filtro."
                    : isEn
                    ? "No databases in this folder. Click <strong>+ New</strong> to create one."
                    : "No hay proyectos en esta carpeta. Pulsa <strong>+ Nuevo</strong> para crear uno."
            }</div>`;
            return;
        }

        let html = `<div class="schema-tree-root" role="tree">`;
        filteredDbs.forEach((db) => {
            const dbName = db.db_name;
            const isActive = Boolean(activeContract && activeContract.db_name === dbName);
            const isExpanded = this.expandedDbs.has(dbName) || Boolean(q && this._getContractForDb(dbName));
            const contract = this._getContractForDb(dbName);
            const isLoading = this.loadingDbs.has(dbName);

            html += `
                <div class="tree-db-group ${isActive ? "is-active-db" : ""}">
                    <div class="tree-row tree-row-db ${isActive ? "active" : ""}" data-tree-db="${escapeHtml(dbName)}" title="${escapeHtml(db.title || dbName)} (${escapeHtml(dbName)}.db)">
                        <button type="button" class="tree-toggle-btn" data-toggle-db="${escapeHtml(dbName)}" aria-label="Expandir ${escapeHtml(dbName)}">
                            ${this._chevronSvg(isExpanded)}
                        </button>
                        <svg class="tree-icon tree-icon-db" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                            <ellipse cx="12" cy="5" rx="8" ry="3"></ellipse>
                            <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"></path>
                            <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"></path>
                        </svg>
                        <span class="tree-label tree-db-name">${escapeHtml(dbName)}</span>
                        ${db.is_draft ? `<span class="tab-badge-amber">${isEn ? "Draft" : "Boceto"}</span>` : ""}
                        <div class="tree-row-actions">
                            <button type="button" class="tree-act-btn" data-tree-new-table="${escapeHtml(dbName)}" title="${isEn ? "Create new table (phpMyAdmin style)" : "Crear nueva tabla (estilo phpMyAdmin)"}">+</button>
                            ${
                                !db.is_draft
                                    ? `
                                <button type="button" class="tree-act-btn" data-clone-db="${escapeHtml(dbName)}" title="${isEn ? "Clone database" : "Clonar proyecto"}">
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                                </button>
                                <button type="button" class="tree-act-btn tree-act-danger" data-delete-db="${escapeHtml(dbName)}" title="${isEn ? "Delete database" : "Eliminar proyecto"}">
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>
                                </button>
                            `
                                    : ""
                            }
                        </div>
                    </div>
            `;

            if (isExpanded) {
                html += `<div class="tree-children">`;
                if (isLoading && !contract) {
                    html += `<div class="tree-empty-leaf">${isEn ? "Loading schema..." : "Cargando esquema..."}</div>`;
                } else if (contract) {
                    const tables = (contract.tables || []).filter((t) => {
                        if (!q) return true;
                        if (dbName.toLowerCase().includes(q)) return true;
                        return (
                            t.name.toLowerCase().includes(q) ||
                            (t.columns || []).some((c) => c.name.toLowerCase().includes(q))
                        );
                    });
                    const views = (contract.views || []).filter((v) => {
                        if (!q) return true;
                        if (dbName.toLowerCase().includes(q)) return true;
                        return v.name.toLowerCase().includes(q);
                    });

                    const tblSecKey = `${dbName}:tables`;
                    const tblSecOpen = this.expandedSections.has(tblSecKey) || Boolean(q);
                    html += `
                        <div class="tree-row tree-row-folder" data-toggle-section="${escapeHtml(tblSecKey)}">
                            <span class="tree-toggle-btn">${this._chevronSvg(tblSecOpen)}</span>
                            <svg class="tree-icon tree-icon-folder" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <rect x="3" y="3" width="18" height="18" rx="2"></rect>
                                <line x1="3" y1="9" x2="21" y2="9"></line>
                                <line x1="9" y1="9" x2="9" y2="21"></line>
                            </svg>
                            <span class="tree-label">${isEn ? "Tables" : "Tablas"}</span>
                            <span class="tree-count">${tables.length}</span>
                            <div class="tree-row-actions">
                                <button type="button" class="tree-act-btn" data-tree-new-table="${escapeHtml(dbName)}" title="${isEn ? "New Table" : "Nueva Tabla"}">+</button>
                            </div>
                        </div>
                    `;

                    if (tblSecOpen) {
                        html += `<div class="tree-children">`;
                        if (tables.length === 0) {
                            html += `<div class="tree-empty-leaf">${isEn ? "No tables yet" : "Sin tablas todavía"}</div>`;
                        } else {
                            tables.forEach((tbl) => {
                                const tblKey = `${dbName}.${tbl.name}`;
                                const tblOpen = this.expandedTables.has(tblKey) || Boolean(q && (tbl.columns || []).some((c) => c.name.toLowerCase().includes(q)));
                                const cols = tbl.columns || [];
                                const idxs = tbl.indexes || [];
                                const fks = (contract.relations || []).filter((r) => r.source_table === tbl.name);

                                html += `
                                    <div class="tree-row tree-row-table" data-tree-table-db="${escapeHtml(dbName)}" data-tree-table="${escapeHtml(tbl.name)}">
                                        <button type="button" class="tree-toggle-btn" data-toggle-table="${escapeHtml(tblKey)}" aria-label="Expandir ${escapeHtml(tbl.name)}">
                                            ${this._chevronSvg(tblOpen)}
                                        </button>
                                        <svg class="tree-icon tree-icon-table" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                                            <rect x="3" y="4" width="18" height="16" rx="1.5"></rect>
                                            <line x1="3" y1="9" x2="21" y2="9"></line>
                                            <line x1="3" y1="14" x2="21" y2="14"></line>
                                            <line x1="10" y1="9" x2="10" y2="20"></line>
                                        </svg>
                                        <span class="tree-label">${escapeHtml(tbl.name)}</span>
                                        <div class="tree-row-actions">
                                            <button type="button" class="tree-act-btn" data-tree-open-data="${escapeHtml(dbName)}|${escapeHtml(tbl.name)}" title="${isEn ? "Browse rows" : "Ver datos"}">
                                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="9" x2="9" y2="21"></line></svg>
                                            </button>
                                            <button type="button" class="tree-act-btn" data-tree-open-struct="${escapeHtml(dbName)}|${escapeHtml(tbl.name)}" title="${isEn ? "Table Structure (phpMyAdmin)" : "Estructura de tabla (phpMyAdmin)"}">
                                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                            </button>
                                            <button type="button" class="tree-act-btn" data-tree-quick-sql="${escapeHtml(dbName)}|${escapeHtml(tbl.name)}" title="SELECT * FROM ${escapeHtml(tbl.name)}">SQL</button>
                                        </div>
                                    </div>
                                `;

                                if (tblOpen) {
                                    const colsKey = `${tblKey}:cols`;
                                    const idxsKey = `${tblKey}:idxs`;
                                    const fksKey = `${tblKey}:fks`;
                                    const colsOpen = !this.expandedSubfolders.has(`!${colsKey}`);
                                    const idxsOpen = this.expandedSubfolders.has(idxsKey);
                                    const fksOpen = this.expandedSubfolders.has(fksKey);

                                    html += `<div class="tree-children">`;
                                    // Subcarpeta Columnas (abierta por defecto al abrir una tabla)
                                    html += `
                                        <div class="tree-row tree-row-subfolder" data-toggle-sub="${escapeHtml(colsKey)}" data-default-open="1">
                                            <span class="tree-toggle-btn">${this._chevronSvg(colsOpen)}</span>
                                            <span class="tree-label">${isEn ? "Columns" : "Columnas"}</span>
                                            <span class="tree-count">${cols.length}</span>
                                        </div>
                                    `;
                                    if (colsOpen) {
                                        html += `<div class="tree-children">`;
                                        cols.forEach((col) => {
                                            const badge = col.is_pk
                                                ? '<span class="tree-badge-pk">PK</span>'
                                                : col.is_fk
                                                ? '<span class="tree-badge-fk">FK</span>'
                                                : col.is_unique
                                                ? '<span class="tree-badge-uq">UQ</span>'
                                                : '<span class="tree-badge-col">·</span>';
                                            const typeTxt = col.length ? `${col.data_type}(${col.length})` : col.data_type;
                                            html += `
                                                <div class="tree-row tree-row-leaf" data-tree-col-db="${escapeHtml(dbName)}" data-tree-col-table="${escapeHtml(tbl.name)}" data-tree-col="${escapeHtml(col.name)}" title="${escapeHtml(col.name)} ${escapeHtml(typeTxt)}${col.nullable ? "" : " NOT NULL"}">
                                                    ${badge}
                                                    <span class="tree-label">${escapeHtml(col.name)}</span>
                                                    <span class="tree-meta">${escapeHtml(typeTxt)}</span>
                                                </div>
                                            `;
                                        });
                                        html += `</div>`;
                                    }

                                    // Subcarpeta Índices
                                    html += `
                                        <div class="tree-row tree-row-subfolder" data-toggle-sub="${escapeHtml(idxsKey)}">
                                            <span class="tree-toggle-btn">${this._chevronSvg(idxsOpen)}</span>
                                            <span class="tree-label">${isEn ? "Indexes" : "Índices"}</span>
                                            <span class="tree-count">${idxs.length}</span>
                                        </div>
                                    `;
                                    if (idxsOpen) {
                                        html += `<div class="tree-children">`;
                                        if (idxs.length === 0) {
                                            html += `<div class="tree-empty-leaf">${isEn ? "None" : "Ninguno"}</div>`;
                                        } else {
                                            idxs.forEach((ix) => {
                                                html += `<div class="tree-row tree-row-leaf"><span class="tree-badge-uq">IX</span><span class="tree-label">idx_${escapeHtml(tbl.name)}_${escapeHtml(ix)}</span></div>`;
                                            });
                                        }
                                        html += `</div>`;
                                    }

                                    // Subcarpeta Claves Foráneas
                                    html += `
                                        <div class="tree-row tree-row-subfolder" data-toggle-sub="${escapeHtml(fksKey)}">
                                            <span class="tree-toggle-btn">${this._chevronSvg(fksOpen)}</span>
                                            <span class="tree-label">${isEn ? "Foreign Keys" : "Claves Foráneas"}</span>
                                            <span class="tree-count">${fks.length}</span>
                                        </div>
                                    `;
                                    if (fksOpen) {
                                        html += `<div class="tree-children">`;
                                        if (fks.length === 0) {
                                            html += `<div class="tree-empty-leaf">${isEn ? "None" : "Ninguna"}</div>`;
                                        } else {
                                            fks.forEach((fk) => {
                                                html += `<div class="tree-row tree-row-leaf" title="${escapeHtml(fk.source_column)} → ${escapeHtml(fk.target_table)}.${escapeHtml(fk.target_column)} (ON DELETE ${escapeHtml(fk.on_delete)})"><span class="tree-badge-fk">FK</span><span class="tree-label">${escapeHtml(fk.source_column)} &rarr; ${escapeHtml(fk.target_table)}</span></div>`;
                                            });
                                        }
                                        html += `</div>`;
                                    }

                                    html += `</div>`;
                                }
                            });
                        }
                        html += `</div>`;
                    }

                    // Carpeta Vistas
                    const vwSecKey = `${dbName}:views`;
                    const vwSecOpen = this.expandedSections.has(vwSecKey) || Boolean(q && views.length > 0);
                    html += `
                        <div class="tree-row tree-row-folder" data-toggle-section="${escapeHtml(vwSecKey)}">
                            <span class="tree-toggle-btn">${this._chevronSvg(vwSecOpen)}</span>
                            <svg class="tree-icon tree-icon-folder" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                                <circle cx="12" cy="12" r="3"></circle>
                            </svg>
                            <span class="tree-label">${isEn ? "Views" : "Vistas"}</span>
                            <span class="tree-count">${views.length}</span>
                        </div>
                    `;
                    if (vwSecOpen) {
                        html += `<div class="tree-children">`;
                        if (views.length === 0) {
                            html += `<div class="tree-empty-leaf">${isEn ? "No views" : "Sin vistas"}</div>`;
                        } else {
                            views.forEach((vw) => {
                                html += `
                                    <div class="tree-row tree-row-view" data-tree-view-db="${escapeHtml(dbName)}" data-tree-view="${escapeHtml(vw.name)}">
                                        <span class="tree-badge-vw">VW</span>
                                        <span class="tree-label">${escapeHtml(vw.name)}</span>
                                    </div>
                                `;
                            });
                        }
                        html += `</div>`;
                    }
                }
                html += `</div>`;
            }

            html += `</div>`;
        });
        html += `</div>`;

        this.container.innerHTML = html;
        this._bindTreeEvents();
    }

    _bindTreeEvents() {
        // Expandir/colapsar BD con el chevron
        this.container.querySelectorAll("[data-toggle-db]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = btn.getAttribute("data-toggle-db");
                if (dbName) this._toggleDbExpand(dbName);
            });
        });

        // Clic en fila de BD -> cargar y expandir
        this.container.querySelectorAll("[data-tree-db]").forEach((row) => {
            row.addEventListener("click", () => {
                const dbName = row.getAttribute("data-tree-db");
                if (!dbName) return;
                this.expandActiveDb(dbName);
                if (this.callbacks.onLoadDb) {
                    this.callbacks.onLoadDb(dbName);
                }
            });
        });

        // Expandir/colapsar carpetas Tablas / Vistas
        this.container.querySelectorAll("[data-toggle-section]").forEach((row) => {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                const key = row.getAttribute("data-toggle-section");
                if (!key) return;
                if (this.expandedSections.has(key)) this.expandedSections.delete(key);
                else this.expandedSections.add(key);
                this.render(this._lastDatabases, this._lastContract, this._lastLang);
            });
        });

        // Expandir/colapsar tabla
        this.container.querySelectorAll("[data-toggle-table]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const key = btn.getAttribute("data-toggle-table");
                if (!key) return;
                if (this.expandedTables.has(key)) this.expandedTables.delete(key);
                else this.expandedTables.add(key);
                this.render(this._lastDatabases, this._lastContract, this._lastLang);
            });
        });

        // Clic en fila de tabla -> seleccionarla (doble clic -> abrir Estructura)
        this.container.querySelectorAll("[data-tree-table]").forEach((row) => {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = row.getAttribute("data-tree-table-db");
                const tblName = row.getAttribute("data-tree-table");
                if (this.callbacks.onSelectTable) {
                    this.callbacks.onSelectTable(dbName, tblName);
                }
            });
            row.addEventListener("dblclick", (e) => {
                e.stopPropagation();
                const dbName = row.getAttribute("data-tree-table-db");
                const tblName = row.getAttribute("data-tree-table");
                if (this.callbacks.onOpenTableStructure) {
                    this.callbacks.onOpenTableStructure(dbName, tblName);
                }
            });
        });

        // Subcarpetas Columnas / Índices / FKs
        this.container.querySelectorAll("[data-toggle-sub]").forEach((row) => {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                const key = row.getAttribute("data-toggle-sub");
                const defaultOpen = row.getAttribute("data-default-open") === "1";
                if (!key) return;
                if (defaultOpen) {
                    const neg = `!${key}`;
                    if (this.expandedSubfolders.has(neg)) this.expandedSubfolders.delete(neg);
                    else this.expandedSubfolders.add(neg);
                } else {
                    if (this.expandedSubfolders.has(key)) this.expandedSubfolders.delete(key);
                    else this.expandedSubfolders.add(key);
                }
                this.render(this._lastDatabases, this._lastContract, this._lastLang);
            });
        });

        // Clic en columna
        this.container.querySelectorAll("[data-tree-col]").forEach((row) => {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = row.getAttribute("data-tree-col-db");
                const tblName = row.getAttribute("data-tree-col-table");
                const colName = row.getAttribute("data-tree-col");
                if (this.callbacks.onSelectColumn) {
                    this.callbacks.onSelectColumn(dbName, tblName, colName);
                }
            });
        });

        // Clic en vista
        this.container.querySelectorAll("[data-tree-view]").forEach((row) => {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = row.getAttribute("data-tree-view-db");
                const vwName = row.getAttribute("data-tree-view");
                if (this.callbacks.onSelectView) {
                    this.callbacks.onSelectView(dbName, vwName);
                }
            });
        });

        // Acciones rápidas en hover
        this.container.querySelectorAll("[data-tree-new-table]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = btn.getAttribute("data-tree-new-table");
                if (this.callbacks.onCreateTable) this.callbacks.onCreateTable(dbName);
            });
        });

        this.container.querySelectorAll("[data-tree-open-data]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const [dbName, tblName] = (btn.getAttribute("data-tree-open-data") || "").split("|");
                if (this.callbacks.onOpenTableData) this.callbacks.onOpenTableData(dbName, tblName);
            });
        });

        this.container.querySelectorAll("[data-tree-open-struct]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const [dbName, tblName] = (btn.getAttribute("data-tree-open-struct") || "").split("|");
                if (this.callbacks.onOpenTableStructure) this.callbacks.onOpenTableStructure(dbName, tblName);
            });
        });

        this.container.querySelectorAll("[data-tree-quick-sql]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const [dbName, tblName] = (btn.getAttribute("data-tree-quick-sql") || "").split("|");
                if (this.callbacks.onQuickSelect) this.callbacks.onQuickSelect(dbName, tblName);
            });
        });

        this.container.querySelectorAll("[data-clone-db]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = btn.getAttribute("data-clone-db");
                if (this.callbacks.onCloneDb) this.callbacks.onCloneDb(dbName);
            });
        });

        this.container.querySelectorAll("[data-delete-db]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const dbName = btn.getAttribute("data-delete-db");
                if (this.callbacks.onDeleteDb) this.callbacks.onDeleteDb(dbName);
            });
        });
    }
}
