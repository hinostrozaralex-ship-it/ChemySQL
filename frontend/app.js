/**
 * Orquestador Principal del Frontend de SGBD-Smart.
 * Conecta el Contrato Maestro JSON con el Lienzo Visual ER, el Auditor Proactivo,
 * el Modo Tutor, el Explorador de Datos Relacional, el Editor SQL Dual y el Escudo Anti-Desastres.
 */

import {
    NLP_PRESETS,
    STORAGE_KEYS,
    apiFetch,
    createInitialState,
    escapeHtml,
    readStorage,
    showToast,
    triggerFileDownload,
    writeStorage,
} from "./modules/core.js";
import { exportExplorerTable, exportSQLResults } from "./modules/export_utils.js";
import { LANG_STORAGE_KEY, applyLanguageToDOM, t } from "./modules/i18n.js";
import { renderLiveSQLInspector, renderProfessionalInspector } from "./modules/inspector.js";
import { SchemaTreeController } from "./modules/schema_tree.js";
import { StructureDesignerController } from "./modules/structure_designer.js";
import { SchemaUndoManager } from "./modules/undo_manager.js";

    const state = createInitialState();
    state.lang = "es";
    const undoManager = new SchemaUndoManager(40);

    let erCanvas = null;
    let relDiagram = null;
    let relDiagramDirty = false;
    let schemaTree = null;
    let structureDesigner = null;
    let tutorCtrl = null;
    let sqlEditor = null;
    let ddlEditor = null;
    let layoutSaveTimer = null;

    function schedulePersistVisualLayout(updatedContract) {
        if (!updatedContract) return;
        state.contract = updatedContract;
        undoManager.record(state.contract);
        clearTimeout(layoutSaveTimer);
        layoutSaveTimer = setTimeout(() => {
            if (!state.contract) return;
            apiFetch("/api/schema/save-layout", {
                method: "POST",
                body: JSON.stringify({ schema_contract: state.contract }),
            }).catch(() => {});
        }, 450);
    }

    function restoreUserPreferences() {
        const savedTheme = readStorage(STORAGE_KEYS.theme);
        if (savedTheme === "dark" || savedTheme === "light") {
            state.theme = savedTheme;
            document.documentElement.setAttribute("data-theme", state.theme);
        }
        const savedLang = readStorage(LANG_STORAGE_KEY);
        if (savedLang === "en" || savedLang === "es") {
            state.lang = savedLang;
            applyLanguageToDOM(state.lang);
        } else {
            apiFetch("/api/health")
                .then((h) => {
                    if (h && (h.default_language === "en" || h.default_language === "es")) {
                        state.lang = h.default_language;
                        applyLanguageToDOM(state.lang);
                    }
                })
                .catch(() => {});
        }
        const savedLeft = Number(readStorage(STORAGE_KEYS.leftWidth));
        if (Number.isFinite(savedLeft) && savedLeft >= 210 && savedLeft <= 440) {
            document.documentElement.style.setProperty("--sidebar-left-width", `${savedLeft}px`);
        }
        const savedRight = Number(readStorage(STORAGE_KEYS.rightWidth));
        if (Number.isFinite(savedRight) && savedRight >= 290 && savedRight <= 560) {
            document.documentElement.style.setProperty("--sidebar-right-width", `${savedRight}px`);
        }
    }

    /* ======================================================================
       Inicialización Principal
       ====================================================================== */
    async function initApp() {
        restoreUserPreferences();
        if (window.innerWidth <= 540 || window.location.search.includes("mobile=1")) {
            document.documentElement.setAttribute("data-viewport", "mobile");
        }
        erCanvas = new window.ERCanvasController({
            onSelectElement: (sel) => handleElementSelected(sel),
            onSchemaMutated: (contract, runAudit = true) => handleLocalSchemaMutation(contract, runAudit),
            onDeleteTable: (tableName) => requestDeleteTable(tableName),
            onLayoutChanged: (updatedContract) => schedulePersistVisualLayout(updatedContract),
        });

        relDiagram = new window.RelationalDiagramController({
            onSelectElement: (sel) => handleElementSelected(sel),
            onNotify: (msg) => showToast(msg),
            getLang: () => state.lang,
            onLayoutChanged: (updatedContract) => schedulePersistVisualLayout(updatedContract),
        });

        tutorCtrl = new window.TutorController({
            onLoadChallengePrompt: (challenge) => {
                const promptEl = document.getElementById("nlp-prompt-input");
                const dbNameEl = document.getElementById("nlp-db-name-input");
                if (promptEl) promptEl.value = challenge.suggested_prompt;
                if (dbNameEl) dbNameEl.value = challenge.id.replace("reto_", "proyecto_");
                setMode("tutor");
                runNLPInference();
            },
        });

        let sqlDebounce = null;
        let sqlLiveInspectDebounce = null;
        sqlEditor = new window.SQLCodeEditorController({
            textareaId: "sql-code-textarea",
            highlightId: "sql-highlight-layer",
            gutterId: "sql-line-gutter",
            popupId: "sql-autocomplete-popup",
            getSchemaContract: () => state.contract,
            onChange: (val) => {
                if (state.mode === "tutor") {
                    clearTimeout(sqlDebounce);
                    sqlDebounce = setTimeout(() => refreshLiveSQLDecomposition(), 240);
                }
                clearTimeout(sqlLiveInspectDebounce);
                sqlLiveInspectDebounce = setTimeout(() => {
                    const inspTab = document.getElementById("right-tab-inspector");
                    if (inspTab && inspTab.classList.contains("active")) {
                        refreshLiveSQLInspectorPanel(val);
                    }
                }, 260);
            },
            onExecuteShortcut: () => executeSQLQuery(false),
            onSaveShortcut: () => saveCurrentSQLFile(false),
        });

        ddlEditor = new window.SQLCodeEditorController({
            textareaId: "ddl-code-textarea",
            highlightId: "ddl-highlight-layer",
            gutterId: "ddl-line-gutter",
            popupId: "ddl-autocomplete-popup",
            getSchemaContract: () => state.contract,
            onExecuteShortcut: () => applyDDLEditsToSchema(),
            onSaveShortcut: () => downloadDDLScript(),
        });

        const ensureDbLoaded = async (dbName) => {
            if (dbName && (!state.contract || state.contract.db_name !== dbName)) {
                await loadDatabaseProject(dbName);
            }
        };

        structureDesigner = new StructureDesignerController({
            container: document.getElementById("structure-designer-root"),
            onSaveTable: async (updatedContract, tblName, deployNow) => {
                if (schemaTree) schemaTree.invalidateCache(updatedContract.db_name);
                await handleLocalSchemaMutation(updatedContract, true);
                if (deployNow) {
                    await approveAndDeploySchema(false);
                }
                if (schemaTree) schemaTree.expandActiveDb(updatedContract.db_name);
                if (structureDesigner) {
                    structureDesigner.setContract(state.contract, state.lang);
                    structureDesigner.openEditTable(tblName);
                }
            },
            onBrowseTable: async (tblName) => {
                if (!state.contract) return;
                if (!state.contract.is_deployed) {
                    await approveAndDeploySchema(false);
                }
                state.explorer.activeTable = tblName;
                state.explorer.page = 1;
                activateCenterView("explorer");
            },
            onInsertRow: async (tblName) => {
                if (!state.contract) return;
                if (!state.contract.is_deployed) {
                    await approveAndDeploySchema(false);
                }
                state.explorer.activeTable = tblName;
                state.explorer.page = 1;
                activateCenterView("explorer");
                setTimeout(() => {
                    document.getElementById("btn-toggle-insert-drawer")?.click();
                }, 80);
            },
            onDropTable: (tblName) => {
                requestDeleteTable(tblName);
            },
            onCreateDatabase: () => {
                document.getElementById("btn-sidebar-new-project")?.click();
            },
        });

        schemaTree = new SchemaTreeController({
            container: document.getElementById("databases-list"),
            filterInput: document.getElementById("schema-tree-filter"),
            refreshBtn: document.getElementById("btn-tree-refresh"),
            countBadge: document.getElementById("db-count-badge"),
            onLoadDb: async (dbName) => {
                await loadDatabaseProject(dbName);
            },
            onFetchDbSchema: async (dbName) => {
                const res = await apiFetch(`/api/databases/${encodeURIComponent(dbName)}`);
                return res.schema_contract;
            },
            onSelectTable: async (dbName, tblName) => {
                await ensureDbLoaded(dbName);
                const tbl = (state.contract?.tables || []).find((t) => t.name === tblName);
                if (tbl) {
                    handleElementSelected({ type: "table", table: tbl.name, data: tbl });
                    activateRightTab("inspector");
                }
            },
            onSelectColumn: async (dbName, tblName, colName) => {
                await ensureDbLoaded(dbName);
                const tbl = (state.contract?.tables || []).find((t) => t.name === tblName);
                const col = (tbl?.columns || []).find((c) => c.name === colName);
                if (col) {
                    handleElementSelected({ type: "column", table: tblName, column: col.name, data: col });
                    activateRightTab("inspector");
                }
            },
            onSelectView: async (dbName, vwName) => {
                await ensureDbLoaded(dbName);
                const vw = (state.contract?.views || []).find((v) => v.name === vwName);
                if (vw) {
                    handleElementSelected({ type: "view", view: vw.name, data: vw });
                    activateRightTab("inspector");
                }
            },
            onOpenTableData: async (dbName, tblName) => {
                await ensureDbLoaded(dbName);
                state.explorer.activeTable = tblName;
                state.explorer.page = 1;
                activateCenterView("explorer");
            },
            onOpenTableStructure: async (dbName, tblName) => {
                await ensureDbLoaded(dbName);
                activateCenterView("structure");
                if (structureDesigner) {
                    structureDesigner.setContract(state.contract, state.lang);
                    structureDesigner.openEditTable(tblName);
                }
            },
            onCreateTable: async (dbName) => {
                await ensureDbLoaded(dbName);
                activateCenterView("structure");
                if (structureDesigner) {
                    structureDesigner.setContract(state.contract, state.lang);
                    structureDesigner.openCreateTable("", 4);
                }
            },
            onQuickSelect: async (dbName, tblName) => {
                await ensureDbLoaded(dbName);
                activateCenterView("sql");
                activateSQLSubtab("dml");
                setSQLCodeValue(`SELECT * FROM ${tblName} LIMIT 50;`);
                await executeSQLQuery(false);
            },
            onCloneDb: async (dbName) => {
                await cloneDatabaseProject(dbName);
            },
            onDeleteDb: (dbName) => {
                requestDeleteProject(dbName);
            },
            onRefresh: async () => {
                await refreshDatabasesList();
                renderDatabasesSidebar();
                showToast(state.lang === "en" ? "Schema tree refreshed." : "Árbol de esquemas actualizado.");
            },
        });

        bindGlobalControls();
        bindResizablePanels();
        bindExplorerControls();
        bindSQLEditorControls();
        bindRelationModal();
        bindShieldModal();
        bindProjectAndDeleteModals();
        bindGlobalDragAndDrop();

        await refreshDatabasesList();

        let openedStartup = false;
        try {
            const startupRes = await apiFetch("/api/startup-file");
            if (startupRes && startupRes.has_file) {
                if (startupRes.imported) {
                    await applyImportedDatabaseResult(startupRes);
                    openedStartup = true;
                } else if (startupRes.error) {
                    showToast(`No se pudo abrir '${startupRes.filename || "archivo"}': ${startupRes.error}`);
                }
            }
        } catch (_err) {
            // Sin archivo inicial
        }

        if (!openedStartup) {
            if (state.databases.length > 0) {
                await loadDatabaseProject(state.databases[0].db_name);
            } else {
                createBlankProjectContract("nuevo_proyecto", "Nuevo Proyecto", true, true);
            }
        }

        const savedMode = readStorage(STORAGE_KEYS.mode);
        if (savedMode === "tutor") {
            setMode("tutor", true);
        }
    }

    async function refreshDatabasesList() {
        try {
            const data = await apiFetch("/api/databases");
            state.databases = data.databases || [];
            state.challenges = data.challenges || [];
            if (data.workspaces_dir) {
                updateWorkspacePathDisplay(data.workspaces_dir);
            }
            renderDatabasesSidebar();
            tutorCtrl.renderChallenges(state.challenges);
        } catch (err) {
            showToast(`Error al cargar catálogo de bases de datos: ${err.message}`);
        }
    }

    function updateWorkspacePathDisplay(dirPath) {
        const el = document.getElementById("workspace-path-display");
        if (!el || !dirPath) return;
        el.textContent = dirPath;
        el.title = `Carpeta conectada: ${dirPath}`;
    }

    async function loadDatabaseProject(dbName) {
        try {
            const data = await apiFetch(`/api/databases/${encodeURIComponent(dbName)}`);
            state.activeDbName = dbName;
            state.contract = data.schema_contract;
            undoManager.reset(state.contract);
            state.ddlPreviews = data.ddl_previews || { sqlite: "", postgresql: "", mysql: "", sqlserver: "" };
            state.history = data.history || [];
            state.selectedElement = state.contract.tables && state.contract.tables[0]
                ? { type: "table", table: state.contract.tables[0].name, data: state.contract.tables[0] }
                : null;

            const promptEl = document.getElementById("nlp-prompt-input");
            const dbNameEl = document.getElementById("nlp-db-name-input");
            if (promptEl && state.contract.source_prompt) {
                promptEl.value = state.contract.source_prompt;
            }
            if (dbNameEl) {
                dbNameEl.value = state.contract.db_name;
            }

            syncAllViews();
            erCanvas.fitToViewport();

            if (state.contract.tables && state.contract.tables.length > 0) {
                state.explorer.activeTable = state.contract.tables[0].name;
                state.explorer.page = 1;
                state.explorer.search = "";
                const searchEl = document.getElementById("explorer-search-input");
                if (searchEl) searchEl.value = "";
                setDefaultSQLForContract(state.contract);
                if (state.contract.is_deployed) {
                    await loadExplorerTableRows();
                } else {
                    renderUndeployedExplorerNotice();
                }
            }
            await refreshLiveSQLDecomposition();
        } catch (err) {
            showToast(`No se pudo abrir '${dbName}': ${err.message}`);
        }
    }

    function setSQLCodeValue(code) {
        if (sqlEditor) {
            sqlEditor.setValue(code);
        } else {
            const textarea = document.getElementById("sql-code-textarea");
            if (textarea) textarea.value = code;
        }
    }

    function setDefaultSQLForContract(contract) {
        if (!contract || !contract.tables || !contract.tables.length) return;
        if (contract.db_name === "taller_mecanico") {
            setSQLCodeValue(
                "SELECT c.nombre AS cliente, v.matricula, v.marca, r.codigo AS orden, r.total\nFROM clientes c\nINNER JOIN vehiculos v ON c.id = v.cliente_id\nINNER JOIN reparaciones r ON v.id = r.vehiculo_id\nORDER BY r.total DESC\nLIMIT 20;"
            );
        } else if (contract.db_name === "biblioteca_municipal") {
            setSQLCodeValue(
                "SELECT s.nombre AS socio, l.titulo AS libro, p.fecha_prestamo, p.fecha_vencimiento, p.devuelto\nFROM socios s\nINNER JOIN prestamos p ON s.id = p.socio_id\nINNER JOIN libros l ON l.id = p.libro_id\nORDER BY p.fecha_prestamo DESC\nLIMIT 20;"
            );
        } else if (contract.relations && contract.relations.length > 0) {
            const r = contract.relations[0];
            setSQLCodeValue(
                `SELECT a.*, b.*\nFROM ${r.target_table} a\nINNER JOIN ${r.source_table} b ON a.${r.target_column} = b.${r.source_column}\nLIMIT 20;`
            );
        } else {
            setSQLCodeValue(`SELECT *\nFROM ${contract.tables[0].name}\nLIMIT 20;`);
        }
    }

    function renderUndeployedExplorerNotice() {
        const thead = document.getElementById("explorer-grid-thead");
        const tbody = document.getElementById("explorer-grid-tbody");
        const summary = document.getElementById("explorer-row-summary");
        if (thead) thead.innerHTML = "";
        if (tbody) {
            tbody.innerHTML = `<tr><td style="text-align:center; padding:28px; color:var(--accent-amber);">Este boceto tiene cambios pendientes de aprobación. Pulsa <strong>Aprobar y Desplegar</strong> en la barra superior para materializar las tablas en SQLite y explorar sus registros.</td></tr>`;
        }
        if (summary) summary.textContent = "Boceto sin desplegar en disco";
    }

    function syncAllViews() {
        if (!state.contract) return;

        // Actualizar cabecera y estado
        const badge = document.getElementById("schema-status-badge");
        const subtitle = document.getElementById("active-project-subtitle");
        const projSelect = document.getElementById("project-select");

        const isEn = state.lang === "en";
        if (badge) {
            if (state.contract.is_deployed) {
                badge.textContent = isEn
                    ? `Deployed in SQLite v${state.contract.version || 1}`
                    : `Desplegado en SQLite v${state.contract.version || 1}`;
                badge.className = "status-pill status-deployed";
            } else {
                badge.textContent = isEn
                    ? "Draft in Review (Pending Approval)"
                    : "Boceto en Revisión (Pendiente de Aprobar)";
                badge.className = "status-pill status-draft";
            }
        }
        if (subtitle) {
            subtitle.textContent = `${state.contract.db_name}.db · ${state.contract.title}`;
        }
        if (projSelect) {
            const tblWord = isEn ? "tables" : "tablas";
            const draftWord = isEn ? "Draft" : "Boceto";
            const exists = state.databases.some((d) => d.db_name === state.contract.db_name);
            let optsHtml = state.databases
                .map(
                    (d) =>
                        `<option value="${escapeHtml(d.db_name)}" ${
                            d.db_name === state.contract.db_name ? "selected" : ""
                        }>${escapeHtml(d.db_name)}.db (${d.table_count} ${tblWord})</option>`
                )
                .join("");
            if (!exists) {
                optsHtml =
                    `<option value="${escapeHtml(state.contract.db_name)}" selected>${escapeHtml(
                        state.contract.db_name
                    )}.db (${draftWord})</option>` + optsHtml;
            }
            projSelect.innerHTML = optsHtml;
        }

        // Actualizar contadores de telemetría
        const tCount = (state.contract.tables || []).length;
        const rCount = (state.contract.relations || []).length;
        const aCount = (state.contract.audit_alerts || []).length;

        const elBadgeTbl = document.getElementById("badge-table-count");
        const elMetTbl = document.getElementById("metric-tables");
        const elMetRel = document.getElementById("metric-relations");
        const elMetAl = document.getElementById("metric-alerts");
        const elRightBadge = document.getElementById("right-tab-alert-badge");

        if (elBadgeTbl) elBadgeTbl.textContent = String(tCount);
        if (elMetTbl) elMetTbl.textContent = String(tCount);
        if (elMetRel) elMetRel.textContent = String(rCount);
        if (elMetAl) elMetAl.textContent = String(aCount);
        if (elRightBadge) elRightBadge.textContent = String(aCount);

        updateIDEStatusBar(tCount, rCount, aCount);

        renderDatabasesSidebar();
        renderMigrationsHistory();
        erCanvas.selectedElement = state.selectedElement;
        erCanvas.render(state.contract);
        if (relDiagram) {
            const relPane = document.getElementById("view-relational");
            if (relPane && relPane.classList.contains("active")) {
                relDiagram.render(state.contract);
                relDiagramDirty = false;
            } else {
                relDiagramDirty = true;
            }
        }
        if (structureDesigner) {
            const structPane = document.getElementById("view-structure");
            if (structPane && structPane.classList.contains("active")) {
                structureDesigner.setContract(state.contract, state.lang);
            } else {
                structureDesigner.contract = state.contract;
                structureDesigner.lang = state.lang;
            }
        }
        syncRelDiagToolbarButtons();
        renderAuditorAlerts();
        renderInspectorEditor();
        renderDDLPreview();
        tutorCtrl.renderContextualLesson(state.contract, state.selectedElement);
        renderExplorerTablePills();
        populateGuidedQueryBuilder();
        renderSQLAutocompleteChips();
    }

    /* ======================================================================
       Barra Lateral Izquierda: Bases de Datos, Árbol de Esquema y Migraciones
       ====================================================================== */
    function updateIDEStatusBar(tCount, rCount, aCount) {
        const dbEl = document.getElementById("status-db-name");
        const dotEngine = document.getElementById("status-engine-dot");
        const countsEl = document.getElementById("status-counts");
        const audDot = document.getElementById("status-auditor-dot");
        const audText = document.getElementById("status-auditor-text");
        const modeEl = document.getElementById("status-mode-label");
        const themeEl = document.getElementById("status-theme-label");

        const isEn = state.lang === "en";
        if (dbEl && state.contract) {
            const verStr = state.contract.is_deployed
                ? `v${state.contract.version || 1}`
                : isEn
                ? "draft"
                : "borrador";
            dbEl.textContent = `${state.contract.db_name}.db (${verStr})`;
        }
        if (dotEngine && state.contract) {
            dotEngine.className = `statusbar-dot ${state.contract.is_deployed ? "ok" : "warn"}`;
        }
        if (countsEl) {
            countsEl.textContent = isEn
                ? `${tCount} table${tCount === 1 ? "" : "s"} · ${rCount} rel.`
                : `${tCount} tabla${tCount === 1 ? "" : "s"} · ${rCount} rel.`;
        }
        if (audDot && audText) {
            audDot.className = `statusbar-dot ${aCount === 0 ? "ok" : "warn"}`;
            audText.textContent = isEn
                ? aCount === 0
                    ? "Audit: 0 alerts"
                    : `Audit: ${aCount} alert${aCount === 1 ? "" : "s"}`
                : aCount === 0
                ? "Auditoría: 0 alertas"
                : `Auditoría: ${aCount} alerta${aCount === 1 ? "" : "s"}`;
        }
        if (modeEl) {
            modeEl.textContent = isEn
                ? state.mode === "tutor"
                    ? "Tutor Mode"
                    : "Standard Mode"
                : state.mode === "tutor"
                ? "Modo Tutor"
                : "Modo Estándar";
        }
        if (themeEl) {
            themeEl.textContent = isEn
                ? state.theme === "light"
                    ? "Light Theme"
                    : "Dark Theme"
                : state.theme === "light"
                ? "Tema Claro"
                : "Tema Oscuro";
        }
    }

    function renderDatabasesSidebar() {
        if (schemaTree) {
            schemaTree.render(state.databases, state.contract, state.lang);
        }
    }

    async function cloneDatabaseProject(sourceDbName) {
        try {
            const res = await apiFetch("/api/projects/clone", {
                method: "POST",
                body: JSON.stringify({ source_db_name: sourceDbName }),
            });
            if (res.cloned && res.db_name) {
                state.databases = res.databases || state.databases;
                await loadDatabaseProject(res.db_name);
                await saveProjectBundle(true);
                showToast(`Proyecto clonado de forma independiente en carpeta '${res.db_name}/'.`);
            }
        } catch (err) {
            showToast(`Error al clonar proyecto: ${err.message}`);
        }
    }

    function renderMigrationsHistory() {
        const container = document.getElementById("migrations-timeline");
        if (!container) return;

        if (!state.history || state.history.length === 0) {
            container.innerHTML = `<div class="inspector-card"><p class="sidebar-helper-text">Aún no hay migraciones desplegadas para este boceto. Pulsa "Aprobar y Desplegar" para crear la versión v1.</p></div>`;
            return;
        }

        container.innerHTML = state.history
            .map(
                (ver) => `
                <article class="inspector-card">
                    <div class="audit-card-header">
                        <strong class="audit-title">Versión v${ver.version_id}</strong>
                        <span class="db-item-meta">${escapeHtml(ver.timestamp)}</span>
                    </div>
                    <p class="sidebar-helper-text">${escapeHtml(ver.summary)}</p>
                    <pre class="ddl-code-preview">${escapeHtml((ver.ddl_statements || []).join("\n"))}</pre>
                </article>
            `
            )
            .join("");
    }

    /* ======================================================================
       Panel Derecho: Auditor Proactivo, Inspector y DDL Multi-Dialecto
       ====================================================================== */
    let activeAuditFilter = "all";

    function exportAuditReportMarkdown() {
        if (!state.contract) return;
        const c = state.contract;
        const alerts = c.audit_alerts || [];
        const summary = (c.tutor_metadata && c.tutor_metadata.audit_summary) || {
            score: Math.max(0, 100 - alerts.length * 5),
            grade: alerts.length === 0 ? "A+" : "B",
            critical: alerts.filter((a) => a.severity === "critical").length,
            warning: alerts.filter((a) => a.severity === "warning").length,
            info: alerts.filter((a) => a.severity === "info").length,
        };
        const lines = [
            `# Informe de Auditoría Técnica · ChemySQL`,
            ``,
            `- **Proyecto:** ${c.title || c.db_name} (\`${c.db_name}.db\`)`,
            `- **Versión de Esquema:** v${c.version || 1}`,
            `- **Fecha:** ${new Date().toISOString().slice(0, 19).replace("T", " ")}`,
            `- **Índice de Salud:** **${summary.score}/100 (Grado ${summary.grade})**`,
            `- **Resumen:** ${summary.critical} críticos · ${summary.warning} avisos · ${summary.info} sugerencias`,
            `- **Entidades:** ${(c.tables || []).length} tablas · ${(c.relations || []).length} relaciones`,
            ``,
            `## Hallazgos y Recomendaciones`,
            ``,
        ];
        if (alerts.length === 0) {
            lines.push(`Esquema 100 % verificado sin alertas pendientes.`);
        } else {
            alerts.forEach((al, idx) => {
                lines.push(`### ${idx + 1}. [${String(al.severity || "").toUpperCase()}] ${al.title}`);
                lines.push(`- **Categoría:** \`${al.category || "general"}\``);
                if (al.affected_table) {
                    lines.push(
                        `- **Elemento:** \`${al.affected_table}${al.affected_column ? "." + al.affected_column : ""}\``
                    );
                }
                lines.push(`- **Detalle técnico:** ${al.technical_message}`);
                if (al.auto_fix_label) {
                    lines.push(`- **Corrección sugerida:** ${al.auto_fix_label}`);
                }
                lines.push(``);
            });
        }
        const mdFilename = `auditoria_${c.db_name || "esquema"}.md`;
        triggerFileDownload(lines.join("\n"), mdFilename, "text/markdown;charset=utf-8");
        showToast(`Informe de auditoría exportado: ${mdFilename}`);
    }

    function renderAuditorAlerts() {
        const container = document.getElementById("auditor-alerts-container");
        if (!container || !state.contract) return;
        const isEn = state.lang === "en";
        const alerts = state.contract.audit_alerts || [];
        const summary = (state.contract.tutor_metadata && state.contract.tutor_metadata.audit_summary) || {
            score: Math.max(
                0,
                100 -
                    alerts.filter((a) => a.severity === "critical").length * 18 -
                    alerts.filter((a) => a.severity === "warning").length * 7 -
                    alerts.filter((a) => a.severity === "info").length * 2
            ),
            grade: alerts.length === 0 ? "A+" : "B",
            critical: alerts.filter((a) => a.severity === "critical").length,
            warning: alerts.filter((a) => a.severity === "warning").length,
            info: alerts.filter((a) => a.severity === "info").length,
            safe_fixable: alerts.filter((a) => a.auto_fix_action).length,
        };

        const scoreTone = summary.score >= 85 ? "ok" : summary.score >= 60 ? "warn" : "crit";

        const filteredAlerts = alerts.filter((al) => {
            if (activeAuditFilter === "all") return true;
            if (activeAuditFilter === "critical") return al.severity === "critical";
            if (activeAuditFilter === "norm") return String(al.category || "").startsWith("normalizacion");
            if (activeAuditFilter === "perf") return al.category === "rendimiento" || al.category === "grafo_relacional";
            if (activeAuditFilter === "sec") return al.category === "seguridad" || al.category === "integridad_dominio" || al.category === "portabilidad";
            return true;
        });

        const sevLabel = isEn
            ? { critical: "Critical", warning: "Warning", suggestion: "Suggestion", info: "Suggestion" }
            : { critical: "Crítico", warning: "Advertencia", suggestion: "Sugerencia", info: "Sugerencia" };

        const headerHtml = `
            <div class="audit-score-card tone-${scoreTone}">
                <div class="audit-score-top">
                    <div>
                        <div class="audit-score-label">${isEn ? "Schema Health Score" : "Índice de Salud del Esquema"}</div>
                        <div class="audit-score-value">${summary.score}<span>/100</span></div>
                    </div>
                    <span class="audit-grade-badge tone-${scoreTone}">${escapeHtml(summary.grade)}</span>
                </div>
                <div class="audit-score-bar"><div class="audit-score-fill tone-${scoreTone}" style="width:${summary.score}%"></div></div>
                <div class="audit-score-meta">
                    <span><strong>${summary.critical}</strong> ${isEn ? "critical" : "críticos"}</span>
                    <span><strong>${summary.warning}</strong> ${isEn ? "warnings" : "avisos"}</span>
                    <span><strong>${summary.info}</strong> ${isEn ? "tips" : "sugerencias"}</span>
                </div>
                <div class="audit-score-actions">
                    ${
                        summary.safe_fixable > 0
                            ? `<button type="button" id="btn-audit-fix-all" class="btn btn-primary btn-sm" style="flex:1;">${
                                  isEn ? `Fix All Safe (${summary.safe_fixable})` : `Corregir Todo (${summary.safe_fixable})`
                              }</button>`
                            : ""
                    }
                    <button type="button" id="btn-audit-export-md" class="btn-tool" style="flex:1;">
                        ${isEn ? "Export Report (.md)" : "Exportar Informe (.md)"}
                    </button>
                </div>
            </div>
            <div class="audit-filter-pills">
                <button type="button" class="pill-btn ${activeAuditFilter === "all" ? "active" : ""}" data-audit-filter="all">${isEn ? "All" : "Todos"} (${alerts.length})</button>
                <button type="button" class="pill-btn ${activeAuditFilter === "critical" ? "active" : ""}" data-audit-filter="critical">${isEn ? "Critical" : "Críticos"} (${summary.critical})</button>
                <button type="button" class="pill-btn ${activeAuditFilter === "norm" ? "active" : ""}" data-audit-filter="norm">1FN/2FN/3FN</button>
                <button type="button" class="pill-btn ${activeAuditFilter === "perf" ? "active" : ""}" data-audit-filter="perf">${isEn ? "Perf" : "Rendimiento"}</button>
                <button type="button" class="pill-btn ${activeAuditFilter === "sec" ? "active" : ""}" data-audit-filter="sec">${isEn ? "Security" : "Seguridad"}</button>
            </div>
        `;

        const cardsHtml =
            filteredAlerts.length === 0
                ? `<div class="inspector-card">
                       <strong class="audit-title" style="color:var(--accent-emerald);">${
                           alerts.length === 0
                               ? isEn
                                   ? "100% Verified Schema (0 Alerts)"
                                   : "Esquema 100 % Verificado (0 Alertas)"
                               : isEn
                               ? "No alerts in this category."
                               : "Sin alertas en esta categoría."
                       }</strong>
                       <p class="sidebar-helper-text">${
                           alerts.length === 0
                               ? isEn
                                   ? "All tables have primary keys, proper normalization, secure domain rules and indexed foreign keys."
                                   : "Todas las tablas cuentan con clave primaria, buena normalización, tipos semánticos exactos, reglas de dominio e índices en claves foráneas."
                               : ""
                       }</p>
                   </div>`
                : filteredAlerts
                      .map((al) => {
                          const lesson = al.tutor_lesson || {};
                          const showLesson = state.mode === "tutor" && lesson.concept;
                          return `
                              <article class="audit-card severity-${escapeHtml(al.severity)}">
                                  <div class="audit-card-header">
                                      <h4 class="audit-title">${escapeHtml(al.title)}</h4>
                                      <span class="severity-badge">${escapeHtml(sevLabel[al.severity] || al.severity)}</span>
                                  </div>
                                  <p class="audit-tech-msg">${escapeHtml(al.technical_message)}</p>
                                  ${
                                      showLesson
                                          ? `
                                      <div class="tutor-micro-lesson">
                                          <strong style="color:var(--accent-amber);">Micro-Lección Tutor: ${escapeHtml(
                                              lesson.concept
                                          )}</strong>
                                          <p>${escapeHtml(lesson.why_it_matters || "")}</p>
                                          ${
                                              lesson.before_example
                                                  ? `
                                              <div class="before-after-grid">
                                                  <div class="ba-box ba-before"><strong>Antes:</strong> ${escapeHtml(
                                                      lesson.before_example
                                                  )}</div>
                                                  <div class="ba-box ba-after"><strong>Después:</strong> ${escapeHtml(
                                                      lesson.after_example || ""
                                                  )}</div>
                                              </div>
                                          `
                                                  : ""
                                          }
                                          ${
                                              lesson.analogy
                                                  ? `<p><em>Analogía cotidiana:</em> ${escapeHtml(lesson.analogy)}</p>`
                                                  : ""
                                          }
                                      </div>
                                  `
                                          : ""
                                  }
                                  ${
                                      al.auto_fix_action
                                          ? `
                                      <button type="button" class="btn btn-secondary btn-sm" data-autofix-id="${escapeHtml(
                                          al.id
                                      )}">
                                          <span>${escapeHtml(al.auto_fix_label || "Aplicar Corrección Automática")}</span>
                                      </button>
                                  `
                                          : ""
                                  }
                              </article>
                          `;
                      })
                      .join("");

        container.innerHTML = headerHtml + cardsHtml;

        container.querySelectorAll("[data-audit-filter]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activeAuditFilter = btn.getAttribute("data-audit-filter") || "all";
                renderAuditorAlerts();
            });
        });

        document.getElementById("btn-audit-export-md")?.addEventListener("click", () => {
            exportAuditReportMarkdown();
        });

        document.getElementById("btn-audit-fix-all")?.addEventListener("click", async () => {
            try {
                const res = await apiFetch("/api/schema/audit/fix-all", {
                    method: "POST",
                    body: JSON.stringify(state.contract),
                });
                state.contract = res.schema_contract;
                state.ddlPreviews = res.ddl_previews;
                state.contract.is_deployed = false;
                undoManager.record(state.contract);
                syncAllViews();
                erCanvas.fitToViewport();
                showToast(res.summary || "Correcciones aplicadas.");
            } catch (err) {
                showToast(`Error al aplicar correcciones: ${err.message}`);
            }
        });

        container.querySelectorAll("[data-autofix-id]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const alertId = btn.getAttribute("data-autofix-id");
                if (!alertId) return;
                try {
                    const res = await apiFetch("/api/schema/autofix", {
                        method: "POST",
                        body: JSON.stringify({
                            schema_contract: state.contract,
                            alert_id: alertId,
                        }),
                    });
                    state.contract = res.schema_contract;
                    state.ddlPreviews = res.ddl_previews;
                    state.contract.is_deployed = false;
                    undoManager.record(state.contract);
                    syncAllViews();
                    erCanvas.fitToViewport();
                    showToast(res.summary || "Corrección automática aplicada al boceto.");
                } catch (err) {
                    showToast(`Error al aplicar corrección: ${err.message}`);
                }
            });
        });
    }

    function refreshLiveSQLInspectorPanel(sqlText) {
        const container = document.getElementById("inspector-editor-container");
        if (!container || !state.contract) return;
        renderLiveSQLInspector(container, sqlText, state.contract, {
            lang: state.lang || "es",
            onJumpToLine: (line) => {
                activateCenterView("sql");
                activateSQLSubtab("dml");
                if (sqlEditor && typeof sqlEditor.jumpToLine === "function") {
                    sqlEditor.jumpToLine(line);
                }
            },
            onSelectElement: (sel) => {
                state.selectedElement = sel;
                renderInspectorEditor();
            },
        });
    }

    function renderInspectorEditor() {
        const container = document.getElementById("inspector-editor-container");
        if (!container || !state.contract) return;
        renderProfessionalInspector(container, state, {
            onSelectElement: (sel) => {
                state.selectedElement = sel;
                renderInspectorEditor();
                if (tutorCtrl) tutorCtrl.renderContextualLesson(state.contract, sel);
            },
            onSchemaMutated: (contract, runAudit = true) => handleLocalSchemaMutation(contract, runAudit),
            onDeleteTable: (tableName) => requestDeleteTable(tableName),
            onOpenTableInExplorer: (tableName) => {
                state.explorer.activeTable = tableName;
                state.explorer.page = 1;
                activateCenterView("explorer");
                renderExplorerTablePills();
                if (state.contract.is_deployed) {
                    loadExplorerTableRows();
                } else {
                    renderUndeployedExplorerNotice();
                }
            },
        });
    }

    function syncRelDiagToolbarButtons() {
        if (!relDiagram) return;
        const isChen = relDiagram.submode === "chen";
        const btnAttrs = document.getElementById("btn-reldiag-toggle-attrs");
        const btnWeakFk = document.getElementById("btn-reldiag-toggle-weakfk");
        const btnPhys = document.getElementById("btn-reldiag-toggle-physical");

        if (btnAttrs) {
            btnAttrs.classList.toggle("hidden", !isChen);
            btnAttrs.textContent = t(relDiagram.showAttributes ? "relHideAttrs" : "relShowAttrs", state.lang);
        }
        if (btnWeakFk) {
            btnWeakFk.classList.toggle("hidden", !isChen);
            btnWeakFk.textContent = t(relDiagram.showWeakFkAttrs ? "relHideWeakFk" : "relShowWeakFk", state.lang);
            btnWeakFk.classList.toggle("active", Boolean(relDiagram.showWeakFkAttrs));
        }
        if (btnPhys) {
            btnPhys.classList.toggle("hidden", isChen);
            btnPhys.textContent = t(relDiagram.showPhysicalDetails ? "relHidePhysical" : "relShowPhysical", state.lang);
            btnPhys.classList.toggle("active", Boolean(relDiagram.showPhysicalDetails));
        }
    }

    function renderDDLPreview() {
        const rawSql = state.ddlPreviews[state.activeDialect] || "-- Sin DDL generado";
        if (ddlEditor) {
            ddlEditor.setValue(rawSql);
        } else {
            const editorEl = document.getElementById("ddl-code-textarea");
            if (editorEl) editorEl.value = rawSql;
        }
        const dialectBadge = document.getElementById("ddl-dialect-badge");
        if (dialectBadge) {
            const labels = {
                sqlite: "SQLITE",
                mysql: "MYSQL",
                sqlserver: "SQL SERVER",
                postgresql: "POSTGRESQL",
            };
            dialectBadge.textContent = labels[state.activeDialect] || state.activeDialect.toUpperCase();
        }
        const styleBtn = document.getElementById("btn-toggle-ddl-style");
        if (styleBtn) {
            const isIdem = state.contract && state.contract.ddl_style === "idempotent";
            styleBtn.textContent = isIdem ? "IF NOT EXISTS: ON" : "IF NOT EXISTS: OFF";
            styleBtn.classList.toggle("active", Boolean(isIdem));
        }
    }

    function activateSQLSubtab(subtab) {
        state.activeSqlSubtab = subtab === "dml" ? "dml" : "ddl";
        document.querySelectorAll("[data-sql-subtab]").forEach((btn) => {
            btn.classList.toggle("active", btn.getAttribute("data-sql-subtab") === state.activeSqlSubtab);
        });
        const ddlPane = document.getElementById("sql-subpane-ddl");
        const dmlPane = document.getElementById("sql-subpane-dml");
        if (ddlPane) ddlPane.classList.toggle("active", state.activeSqlSubtab === "ddl");
        if (dmlPane) dmlPane.classList.toggle("active", state.activeSqlSubtab === "dml");

        const hintEl = document.getElementById("sql-subtab-hint");
        if (hintEl) {
            hintEl.textContent =
                state.activeSqlSubtab === "ddl"
                    ? "Código DDL sincronizado bidireccionalmente con el Lienzo ER"
                    : "Consultas DML interactivas con EXPLAIN QUERY PLAN y Escudo Anti-Desastres";
        }
        if (state.activeSqlSubtab === "ddl" && ddlEditor) {
            ddlEditor.refreshHighlight();
        } else if (state.activeSqlSubtab === "dml" && sqlEditor) {
            sqlEditor.refreshHighlight();
            refreshLiveSQLDecomposition();
        }
    }

    async function applyDDLEditsToSchema() {
        const editedSql = ddlEditor
            ? ddlEditor.getValue().trim()
            : (document.getElementById("ddl-code-textarea")?.value || "").trim();
        if (!editedSql) {
            showToast("El código DDL está vacío.");
            return;
        }
        try {
            const res = await apiFetch("/api/schema/parse-ddl", {
                method: "POST",
                body: JSON.stringify({
                    sql: editedSql,
                    schema_contract: state.contract,
                }),
            });
            state.contract = res.schema_contract;
            state.ddlPreviews = res.ddl_previews;
            state.contract.is_deployed = false;
            undoManager.record(state.contract);
            syncAllViews();
            showToast("Cambios del código DDL aplicados al Lienzo ER y al Auditor.");
        } catch (err) {
            showToast(err.message);
        }
    }

    async function downloadDDLScript() {
        const ddl =
            (ddlEditor && ddlEditor.getValue()) ||
            state.ddlPreviews[state.activeDialect] ||
            "";
        const filename = `${(state.contract && state.contract.db_name) || "esquema"}_${state.activeDialect}.sql`;
        try {
            const res = await apiFetch("/api/files/save-sql", {
                method: "POST",
                body: JSON.stringify({
                    content: ddl,
                    filename: filename,
                    save_as: true,
                }),
            });
            if (res.saved) {
                showToast(`Script DDL guardado en: ${res.path}`);
            }
        } catch (_err) {
            triggerFileDownload(ddl, filename, "text/sql;charset=utf-8");
            showToast(`Script descargado: ${filename}`);
        }
    }

    async function exportFullDatabaseSQL() {
        if (!state.contract) return;
        try {
            const exp = await apiFetch("/api/schema/export-sql", {
                method: "POST",
                body: JSON.stringify({
                    schema_contract: state.contract,
                    dialect: state.activeDialect,
                    include_data: true,
                }),
            });
            try {
                const savedRes = await apiFetch("/api/files/save-sql", {
                    method: "POST",
                    body: JSON.stringify({
                        content: exp.content,
                        filename: exp.filename,
                        save_as: true,
                    }),
                });
                if (savedRes.saved) {
                    showToast(
                        `Exportado (${state.activeDialect.toUpperCase()}): ${exp.table_count} tablas y ${exp.row_count} registros en ${savedRes.path}`
                    );
                }
            } catch (_saveErr) {
                triggerFileDownload(exp.content, exp.filename, exp.mime_type || "text/sql;charset=utf-8");
                showToast(
                    `Descargado ${exp.filename} (${exp.table_count} tablas · ${exp.row_count} registros).`
                );
            }
        } catch (err) {
            showToast(err.message);
        }
    }

    function handleElementSelected(selection) {
        state.selectedElement = selection;
        renderInspectorEditor();
        tutorCtrl.renderContextualLesson(state.contract, selection);

        if (state.mode === "tutor") {
            activateRightTab("tutor");
        }
    }

    let _auditMutationSeq = 0;

    function _structuralSignature(contract) {
        if (!contract) return "";
        return JSON.stringify({
            db_name: contract.db_name,
            title: contract.title,
            dialect: contract.dialect,
            collation: contract.collation,
            tables: (contract.tables || []).map((t) => ({
                name: t.name,
                primary_key: t.primary_key,
                indexes: t.indexes,
                columns: t.columns,
            })),
            views: (contract.views || []).map((v) => ({ name: v.name, select_sql: v.select_sql })),
            relations: contract.relations || [],
        });
    }

    async function handleLocalSchemaMutation(contract, runAudit = true, recordHistory = true) {
        const mySeq = ++_auditMutationSeq;
        state.contract = contract;
        state.contract.is_deployed = false;
        if (!runAudit) {
            if (recordHistory) undoManager.record(state.contract);
            syncAllViews();
            return;
        }
        try {
            const res = await apiFetch("/api/schema/audit", {
                method: "POST",
                body: JSON.stringify(state.contract),
            });
            if (mySeq !== _auditMutationSeq) return;
            state.contract = res.schema_contract;
            state.ddlPreviews = res.ddl_previews;
            if (recordHistory) undoManager.record(state.contract);
            syncAllViews();
        } catch (err) {
            showToast(`Error al auditar cambios: ${err.message}`);
        }
    }

    async function performSchemaUndo() {
        const prev = undoManager.undo();
        if (!prev) return;
        const wasDeployed = Boolean(state.contract && state.contract.is_deployed);
        const layoutOnly = _structuralSignature(state.contract) === _structuralSignature(prev);
        state.selectedElement = null;
        if (relDiagram) relDiagram.lastDbKey = "";
        if (layoutOnly) {
            prev.is_deployed = wasDeployed;
            state.contract = prev;
            syncAllViews();
            schedulePersistVisualLayout();
        } else {
            await handleLocalSchemaMutation(prev, true, false);
        }
        syncRelDiagToolbarButtons();
        showToast(state.lang === "en" ? "Undo applied to schema." : "Deshacer aplicado al esquema.");
    }

    async function performSchemaRedo() {
        const next = undoManager.redo();
        if (!next) return;
        const wasDeployed = Boolean(state.contract && state.contract.is_deployed);
        const layoutOnly = _structuralSignature(state.contract) === _structuralSignature(next);
        state.selectedElement = null;
        if (relDiagram) relDiagram.lastDbKey = "";
        if (layoutOnly) {
            next.is_deployed = wasDeployed;
            state.contract = next;
            syncAllViews();
            schedulePersistVisualLayout();
        } else {
            await handleLocalSchemaMutation(next, true, false);
        }
        syncRelDiagToolbarButtons();
        showToast(state.lang === "en" ? "Redo applied to schema." : "Rehacer aplicado al esquema.");
    }

    /* ======================================================================
       Flujo Central: Inferencia NLP y Aprobación / Despliegue Explícito
       ====================================================================== */
    async function runNLPInference(options = {}) {
        const promptEl = document.getElementById("nlp-prompt-input");
        const dbNameEl = document.getElementById("nlp-db-name-input");
        const strictEl = document.getElementById("nlp-strict-mode-toggle");
        const naturalPkEl = document.getElementById("nlp-natural-pk-toggle");
        const text = promptEl ? promptEl.value.trim() : "";
        const dbName = dbNameEl ? dbNameEl.value.trim() : "";
        const strictMode = Boolean(strictEl && strictEl.checked);
        const naturalPk = Boolean(naturalPkEl ? naturalPkEl.checked : true);
        const preserveDbName = Boolean(options && options.preserveDbName);

        if (!text) {
            showToast("Escribe una descripción en español o inglés para generar el esquema.");
            return;
        }

        try {
            const res = await apiFetch("/api/nlp/infer", {
                method: "POST",
                body: JSON.stringify({
                    text: text,
                    db_name: dbName || null,
                    dialect: state.activeDialect,
                    strict_mode: strictMode,
                    natural_pk: naturalPk,
                    preserve_db_name: preserveDbName,
                }),
            });
            state.contract = res.schema_contract;
            undoManager.reset(state.contract);
            state.activeDbName = state.contract.db_name;
            state.ddlPreviews = res.ddl_previews;
            if (dbNameEl && state.contract.db_name) {
                dbNameEl.value = state.contract.db_name;
            }
            state.activeSqlFile = {
                filename: `${state.contract.db_name}.sql`,
                path: null,
            };
            updateActiveSQLFilenameUI();
            state.selectedElement = state.contract.tables[0]
                ? { type: "table", table: state.contract.tables[0].name, data: state.contract.tables[0] }
                : null;
            setDefaultSQLForContract(state.contract);
            activateCenterView("canvas");
            syncAllViews();
            erCanvas.fitToViewport();
            showToast(
                `Boceto '${state.contract.db_name}' generado: ${state.contract.tables.length} tablas y ${state.contract.relations.length} relaciones. Script DDL cargado en Editor SQL Dual.`
            );
        } catch (err) {
            showToast(`Error en motor NLP: ${err.message}`);
        }
    }

    async function approveAndDeploySchema(confirmedDestructive = false) {
        if (!state.contract) return;
        const existingDb = state.databases.find((d) => d.db_name === state.contract.db_name);
        const shouldPopulateMock = !existingDb || (existingDb.total_rows || 0) === 0;
        try {
            const res = await apiFetch("/api/schema/deploy", {
                method: "POST",
                body: JSON.stringify({
                    schema_contract: state.contract,
                    populate_mock_data: shouldPopulateMock,
                    mock_rows_per_table: 12,
                    confirmed_destructive_migration: Boolean(confirmedDestructive),
                }),
            });

            if (res.requires_migration_confirmation && res.migration_warning) {
                const warn = res.migration_warning;
                const details = [];
                if (warn.dropped_tables && warn.dropped_tables.length > 0) {
                    details.push(`Tablas a eliminar: ${warn.dropped_tables.join(", ")}`);
                }
                if (warn.dropped_columns && warn.dropped_columns.length > 0) {
                    details.push(
                        `Columnas a eliminar: ${warn.dropped_columns
                            .map((dc) => `${dc.table}.${dc.column}`)
                            .join(", ")}`
                    );
                }
                const delModal = document.getElementById("confirm-delete-modal");
                const titleEl = document.getElementById("confirm-del-title");
                const subEl = document.getElementById("confirm-del-subtitle");
                const msgEl = document.getElementById("confirm-del-message");
                const confirmBtn = document.getElementById("btn-confirm-del-modal");
                if (delModal && msgEl) {
                    if (titleEl) {
                        titleEl.textContent =
                            state.lang === "en"
                                ? "Destructive Migration Detected"
                                : "Migración con Eliminación de Estructura";
                    }
                    if (subEl) {
                        subEl.textContent =
                            state.lang === "en"
                                ? "Automatic .db.bak backup will be created before applying"
                                : "Se creará copia automática en backups/ (.db.bak) antes de aplicar";
                    }
                    msgEl.textContent = `${details.join(" · ")}. Las tablas afectadas contienen ${warn.affected_rows} registro(s) en disco. ¿Deseas confirmar la migración?`;
                    if (confirmBtn) {
                        confirmBtn.textContent =
                            state.lang === "en" ? "Backup & Migrate" : "Crear Backup y Migrar";
                    }
                    pendingDeleteCallback = async () => {
                        if (confirmBtn) {
                            confirmBtn.textContent =
                                state.lang === "en" ? "Delete Permanently" : "Eliminar Definitivamente";
                        }
                        await approveAndDeploySchema(true);
                    };
                    delModal.classList.remove("hidden");
                }
                return;
            }

            state.contract = res.schema_contract;
            undoManager.reset(state.contract);
            state.activeDbName = state.contract.db_name;
            state.ddlPreviews = res.ddl_previews;
            state.history = res.history || [];
            state.databases = res.databases || state.databases;
            syncAllViews();
            erCanvas.fitToViewport();

            if (state.contract.tables.length > 0) {
                state.explorer.activeTable = state.contract.tables[0].name;
                await loadExplorerTableRows();
            }
            // Sincronizar automáticamente en la carpeta del proyecto los PNGs (Chen y Lienzo ER) y el script activo
            await saveProjectBundle(true);
            const bakNote = res.backup_path ? " (Backup .bak creado en backups/)" : "";
            showToast(
                shouldPopulateMock
                    ? `Esquema v${state.contract.version} aprobado y guardado en carpeta '${state.contract.db_name}/' con datos de prueba coherentes.`
                    : `Esquema v${state.contract.version} actualizado en carpeta '${state.contract.db_name}/' preservando los registros existentes.${bakNote}`
            );
        } catch (err) {
            showToast(`Error al desplegar base de datos: ${err.message}`);
        }
    }

    async function saveProjectBundle(silent = false) {
        if (!state.contract) return;
        try {
            const activeScript =
                sqlEditor && typeof sqlEditor.getValue === "function"
                    ? sqlEditor.getValue()
                    : (document.getElementById("sql-code-textarea")?.value || "");
            let chenPng = null;
            let erPng = null;
            if (relDiagram && typeof relDiagram.getChenPngDataUrl === "function") {
                try {
                    chenPng = await relDiagram.getChenPngDataUrl(state.contract);
                } catch (_) {
                    chenPng = null;
                }
            }
            if (erCanvas && typeof erCanvas.getErCanvasPngDataUrl === "function") {
                try {
                    erPng = await erCanvas.getErCanvasPngDataUrl(state.contract);
                } catch (_) {
                    erPng = null;
                }
            }
            const res = await apiFetch("/api/projects/save", {
                method: "POST",
                body: JSON.stringify({
                    schema_contract: state.contract,
                    active_sql_script: activeScript,
                    chen_png_base64: chenPng,
                    er_png_base64: erPng,
                }),
            });
            if (res.databases) {
                state.databases = res.databases;
                renderDatabasesSidebar();
            }
            if (!silent) {
                const count = (res.files || []).length;
                showToast(
                    `Proyecto guardado en '${res.db_name}/' (${count} archivos actualizados: .chemysql, .mysql, .sql, Chen PNG y ER PNG).`
                );
            }
        } catch (err) {
            if (!silent) {
                showToast(`Error al guardar carpeta del proyecto: ${err.message}`);
            }
        }
    }

    /* ======================================================================
       Explorador de Datos Relacional y Previsualización Flotante FK
       ====================================================================== */
    function renderExplorerTablePills() {
        const container = document.getElementById("explorer-table-pills");
        if (!container || !state.contract) return;

        const tables = state.contract.tables || [];
        const views = state.contract.views || [];
        const allItems = [
            ...tables.map((t) => ({ name: t.name, isView: false })),
            ...views.map((v) => ({ name: v.name, isView: true })),
        ];
        if (!state.explorer.activeTable && allItems.length > 0) {
            state.explorer.activeTable = allItems[0].name;
        }

        container.innerHTML = allItems
            .map(
                (it) => `
                <button type="button" class="table-pill-btn ${
                    state.explorer.activeTable === it.name ? "active" : ""
                }" data-exp-table="${escapeHtml(it.name)}">
                    ${it.isView ? '<i class="badge-view" style="margin-right:4px;">VIEW</i>' : ""}${escapeHtml(it.name)}
                </button>
            `
            )
            .join("");

        container.querySelectorAll("[data-exp-table]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                state.explorer.activeTable = btn.getAttribute("data-exp-table");
                state.explorer.page = 1;
                renderExplorerTablePills();
                await loadExplorerTableRows();
            });
        });
    }

    async function loadExplorerTableRows() {
        if (!state.contract || !state.explorer.activeTable) return;
        if (!state.contract.is_deployed) {
            renderUndeployedExplorerNotice();
            return;
        }
        try {
            const url = `/api/databases/${encodeURIComponent(
                state.contract.db_name
            )}/tables/${encodeURIComponent(state.explorer.activeTable)}/rows?page=${
                state.explorer.page
            }&page_size=${state.explorer.pageSize}&search=${encodeURIComponent(state.explorer.search)}`;
            const data = await apiFetch(url);
            state.explorer.isView = Boolean(data.is_view);
            state.explorer.columns = data.columns || [];
            state.explorer.rows = data.rows || [];
            state.explorer.totalRows = data.total_rows || 0;
            state.explorer.totalPages = data.total_pages || 1;
            const addRowBtn = document.getElementById("btn-explorer-add-row");
            const expSqlBtn = document.getElementById("btn-explorer-export-sql");
            if (addRowBtn) addRowBtn.classList.toggle("hidden", state.explorer.isView);
            if (expSqlBtn) expSqlBtn.title = state.explorer.isView ? "Exportar definición CREATE VIEW" : "Exportar sentencias INSERT SQL";
            renderExplorerDataGrid();
        } catch (err) {
            showToast(`Error al leer registros: ${err.message}`);
        }
    }

    function renderExplorerDataGrid() {
        const thead = document.getElementById("explorer-grid-thead");
        const tbody = document.getElementById("explorer-grid-tbody");
        const summary = document.getElementById("explorer-row-summary");
        const pageInd = document.getElementById("explorer-page-indicator");
        if (!thead || !tbody) return;

        const isView = Boolean(state.explorer.isView);
        const cols = state.explorer.columns;
        const pkCols = cols.filter((c) => c.is_pk);
        const effectivePkCols = pkCols.length > 0 ? pkCols : [cols[0] || { name: "id" }];
        const pkColNames = new Set(effectivePkCols.map((c) => c.name));
        const pkColObj = effectivePkCols[0];

        thead.innerHTML = `
            <tr>
                ${cols
                    .map(
                        (c) => `
                    <th>
                        ${c.is_pk ? '<i class="badge-pk">PK</i> ' : ""}
                        ${c.is_fk ? `<i class="badge-fk">FK &rarr; ${escapeHtml(c.fk_target_table)}</i> ` : ""}
                        ${escapeHtml(c.name)}
                    </th>
                `
                    )
                    .join("")}
                ${isView ? "" : "<th>Acciones</th>"}
            </tr>
        `;

        if (state.explorer.rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="${cols.length + (isView ? 0 : 1)}" style="text-align:center; padding:24px; color:var(--text-secondary);">${
                isView
                    ? "La vista virtual no devolvió registros actualmente."
                    : 'No hay registros en esta tabla. Usa el botón "Mock Data" o "+ Nuevo Registro".'
            }</td></tr>`;
        } else {
            tbody.innerHTML = state.explorer.rows
                .map((row) => {
                    const pkMap = {};
                    effectivePkCols.forEach((p) => {
                        pkMap[p.name] = row[p.name];
                    });
                    const pkJson = JSON.stringify(pkMap);
                    const pkVal = row[pkColObj.name];
                    const cellsHtml = cols
                        .map((c) => {
                            const val = row[c.name];
                            if (!isView && c.is_fk && c.fk_target_table && val !== null && val !== undefined) {
                                return `
                                    <td>
                                        <button type="button" class="fk-cell-btn" data-fk-table="${escapeHtml(
                                            c.fk_target_table
                                        )}" data-fk-col="${escapeHtml(
                                    c.fk_target_column || "id"
                                )}" data-fk-val="${escapeHtml(val)}">
                                            <span>#${escapeHtml(val)} &rarr; ${escapeHtml(c.fk_target_table)}</span>
                                        </button>
                                    </td>
                                `;
                            }
                            const isNull = val === null || val === undefined;
                            const isNum = typeof val === "number";
                            const rendered = isNull ? '<span class="cell-null">NULL</span>' : escapeHtml(val);
                            if (isView) {
                                return `<td class="${isNum ? "cell-num" : ""}">${rendered}</td>`;
                            }
                            return `<td class="${isNum ? "cell-num" : ""}" data-edit-col="${escapeHtml(c.name)}" data-pk-val="${escapeHtml(
                                pkVal
                            )}" data-pk-json="${escapeHtml(pkJson)}" data-raw-val="${isNull ? "" : escapeHtml(val)}" title="${
                                pkColNames.has(c.name) ? "Clave primaria" : "Doble clic para editar valor"
                            }">${rendered}</td>`;
                        })
                        .join("");

                    return `
                        <tr>
                            ${cellsHtml}
                            ${
                                isView
                                    ? ""
                                    : `<td>
                                <button type="button" class="btn-xs" data-del-pk="${escapeHtml(
                                    pkVal
                                )}" data-pk-json="${escapeHtml(pkJson)}" style="color:var(--accent-crimson);">Eliminar</button>
                            </td>`
                            }
                        </tr>
                    `;
                })
                .join("");
        }

        if (summary) {
            summary.textContent = isView
                ? `${state.explorer.totalRows} registros en vista '${state.explorer.activeTable}' (Solo lectura)`
                : `${state.explorer.totalRows} registros en '${state.explorer.activeTable}'`;
        }
        if (pageInd) {
            pageInd.textContent = `Página ${state.explorer.page} de ${state.explorer.totalPages}`;
        }

        // Eventos de Previsualización Flotante FK
        tbody.querySelectorAll("[data-fk-table]").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const targetTbl = btn.getAttribute("data-fk-table");
                const targetCol = btn.getAttribute("data-fk-col");
                const val = btn.getAttribute("data-fk-val");
                const rect = btn.getBoundingClientRect();
                openFKPreviewPopover(targetTbl, targetCol, val, rect);
            });
        });

        // Edición en línea con doble clic
        tbody.querySelectorAll("[data-edit-col]").forEach((td) => {
            td.addEventListener("dblclick", () => {
                if (td.querySelector("input")) return;
                const colName = td.getAttribute("data-edit-col");
                const pkVal = td.getAttribute("data-pk-val");
                const pkJsonRaw = td.getAttribute("data-pk-json");
                if (pkColNames.has(colName)) return;
                let pkValuesObj = null;
                try {
                    pkValuesObj = pkJsonRaw ? JSON.parse(pkJsonRaw) : null;
                } catch (_err) {
                    pkValuesObj = null;
                }
                const oldVal = td.getAttribute("data-raw-val") !== null ? td.getAttribute("data-raw-val") : td.textContent;
                const input = document.createElement("input");
                input.type = "text";
                input.className = "control-input-sm";
                input.value = oldVal;
                input.style.width = "100%";
                td.innerHTML = "";
                td.appendChild(input);
                input.focus();

                const commitEdit = async () => {
                    const newVal = input.value;
                    if (newVal === oldVal) {
                        td.textContent = oldVal;
                        return;
                    }
                    try {
                        await apiFetch("/api/explorer/cell", {
                            method: "PUT",
                            body: JSON.stringify({
                                db_name: state.contract.db_name,
                                table_name: state.explorer.activeTable,
                                pk_column: pkColObj.name,
                                pk_value: pkVal,
                                pk_values: pkValuesObj,
                                target_column: colName,
                                new_value: newVal,
                            }),
                        });
                        td.setAttribute("data-raw-val", newVal);
                        td.textContent = newVal;
                        showToast(`Celda '${colName}' actualizada en SQLite.`);
                    } catch (err) {
                        td.textContent = oldVal;
                        showToast(err.message);
                    }
                };

                input.addEventListener("blur", commitEdit);
                input.addEventListener("keydown", (ev) => {
                    if (ev.key === "Enter") input.blur();
                    if (ev.key === "Escape") {
                        input.value = oldVal;
                        input.blur();
                    }
                });
            });
        });

        // Eliminar fila (soporta PK simple y PK compuesta)
        tbody.querySelectorAll("[data-del-pk]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const pkVal = btn.getAttribute("data-del-pk");
                const pkJsonRaw = btn.getAttribute("data-pk-json");
                try {
                    let deleteUrl = `/api/explorer/row?db_name=${encodeURIComponent(
                        state.contract.db_name
                    )}&table_name=${encodeURIComponent(
                        state.explorer.activeTable
                    )}&pk_column=${encodeURIComponent(pkColObj.name)}&pk_value=${encodeURIComponent(pkVal)}`;
                    if (pkJsonRaw) {
                        deleteUrl += `&pk_values=${encodeURIComponent(pkJsonRaw)}`;
                    }
                    await apiFetch(deleteUrl, { method: "DELETE" });
                    showToast(`Registro eliminado correctamente.`);
                    await loadExplorerTableRows();
                } catch (err) {
                    showToast(err.message);
                }
            });
        });
    }

    async function openFKPreviewPopover(targetTable, targetColumn, value, anchorRect) {
        const popover = document.getElementById("fk-preview-popover");
        const titleEl = document.getElementById("fk-popover-title");
        const bodyEl = document.getElementById("fk-popover-body");
        if (!popover || !titleEl || !bodyEl) return;

        popover.classList.remove("hidden");
        const top = Math.min(window.innerHeight - 240, anchorRect.bottom + 6);
        const left = Math.min(window.innerWidth - 340, Math.max(12, anchorRect.left));
        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;

        titleEl.textContent = `Cargando ${targetTable}.${targetColumn} = ${value}...`;
        bodyEl.innerHTML = "";

        try {
            const url = `/api/databases/${encodeURIComponent(
                state.contract.db_name
            )}/fk-preview?target_table=${encodeURIComponent(
                targetTable
            )}&target_column=${encodeURIComponent(targetColumn)}&value=${encodeURIComponent(value)}`;
            const data = await apiFetch(url);
            if (!data.found) {
                titleEl.textContent = `${targetTable} #${value} (No encontrado)`;
                return;
            }
            titleEl.textContent = `${targetTable} · ${data.headline}`;
            bodyEl.innerHTML = Object.entries(data.record || {})
                .map(
                    ([k, v]) => `
                    <div class="fk-kv-row">
                        <span class="fk-kv-key">${escapeHtml(k)}</span>
                        <span class="fk-kv-val">${escapeHtml(v)}</span>
                    </div>
                `
                )
                .join("");
        } catch (err) {
            titleEl.textContent = "Error al previsualizar FK";
            bodyEl.textContent = err.message;
        }
    }

    /* ======================================================================
       Editor SQL Dual, Asistente por Reglas, EXPLAIN QUERY PLAN y Escudo
       ====================================================================== */
    function populateGuidedQueryBuilder() {
        const tblSel = document.getElementById("qb-table");
        const joinSel = document.getElementById("qb-join");
        const whereColSel = document.getElementById("qb-where-col");
        const groupColSel = document.getElementById("qb-group-col");
        const orderColSel = document.getElementById("qb-order-col");
        if (!tblSel || !state.contract) return;

        const tables = state.contract.tables || [];
        tblSel.innerHTML = tables
            .map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`)
            .join("");

        const updateDependentDropdowns = () => {
            const selectedTable = tblSel.value;
            const tblObj = tables.find((t) => t.name === selectedTable);
            if (!tblObj) return;

            const rels = (state.contract.relations || []).filter(
                (r) => r.source_table === selectedTable || r.target_table === selectedTable
            );
            joinSel.innerHTML =
                `<option value="">Sin cruce JOIN</option>` +
                rels
                    .map((r) => {
                        const otherTable = r.source_table === selectedTable ? r.target_table : r.source_table;
                        const onCond =
                            r.source_table === selectedTable
                                ? `${selectedTable}.${r.source_column} = ${otherTable}.${r.target_column}`
                                : `${selectedTable}.${r.target_column} = ${otherTable}.${r.source_column}`;
                        return `<option value="INNER JOIN ${escapeHtml(otherTable)} ON ${escapeHtml(
                            onCond
                        )}">INNER JOIN ${escapeHtml(otherTable)} (${escapeHtml(onCond)})</option>
                        <option value="LEFT JOIN ${escapeHtml(otherTable)} ON ${escapeHtml(
                            onCond
                        )}">LEFT JOIN ${escapeHtml(otherTable)}</option>`;
                    })
                    .join("");

            const colOpts = (tblObj.columns || [])
                .map(
                    (c) =>
                        `<option value="${escapeHtml(selectedTable)}.${escapeHtml(c.name)}">${escapeHtml(
                            c.name
                        )} (${escapeHtml(c.data_type)})</option>`
                )
                .join("");
            whereColSel.innerHTML = `<option value="">Sin filtro WHERE</option>` + colOpts;
            if (groupColSel) {
                groupColSel.innerHTML = `<option value="">Sin GROUP BY</option>` + colOpts;
            }
            orderColSel.innerHTML = `<option value="">Orden natural</option>` + colOpts;
        };

        tblSel.onchange = updateDependentDropdowns;
        updateDependentDropdowns();
    }

    function renderSQLAutocompleteChips() {
        const container = document.getElementById("sql-autocomplete-chips");
        const textarea = document.getElementById("sql-code-textarea");
        if (!container || !textarea || !state.contract) return;

        const chips = [
            ...(state.contract.tables || []).map((t) => t.name),
            ...(state.contract.views || []).map((v) => v.name),
        ];
        container.innerHTML = chips
            .map(
                (name) =>
                    `<button type="button" class="pill-btn" data-insert-token="${escapeHtml(name)}">${escapeHtml(
                        name
                    )}</button>`
            )
            .join("");

        container.querySelectorAll("[data-insert-token]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const tok = btn.getAttribute("data-insert-token");
                if (sqlEditor) {
                    sqlEditor.insertTokenAtCursor(tok);
                }
            });
        });
    }

    async function refreshLiveSQLDecomposition() {
        const textarea = document.getElementById("sql-code-textarea");
        if (!textarea) return;
        try {
            const breakdown = await apiFetch("/api/query/decompose", {
                method: "POST",
                body: JSON.stringify({ sql: textarea.value }),
            });
            tutorCtrl.renderSQLBreakdown(breakdown);
        } catch (_err) {
            // Silenciar errores mientras el usuario escribe
        }
    }

    function renderInspectorSQLError(sqlErr, lineOffset = 0) {
        const container = document.getElementById("inspector-editor-container");
        if (!container || !sqlErr) return;
        const lang = state.lang || "es";
        const realLine = Math.max(1, Number(sqlErr.line || 1) + Number(lineOffset || 0));

        // Asegurar que el panel derecho esté visible y enfocado en el Inspector
        const rightPanel = document.getElementById("right-panel");
        const rightResizer = document.getElementById("resizer-right");
        if (rightPanel) rightPanel.classList.remove("panel-collapsed");
        if (rightResizer) rightResizer.classList.remove("panel-collapsed");
        activateRightTab("inspector");

        container.innerHTML = `
            <div class="inspector-error-card">
                <div class="inspector-error-header">
                    <h3 class="sidebar-heading" style="color:var(--accent-crimson);">${escapeHtml(t("errTitle", lang))}</h3>
                    <span class="inspector-error-badge">${escapeHtml(t("errLinePrefix", lang))} ${realLine}</span>
                </div>
                ${
                    sqlErr.rolled_back
                        ? `<div class="inspector-rollback-pill">${escapeHtml(t("errRollbackBadge", lang))}</div>`
                        : ""
                }
                <p style="font-size:12.5px; color:var(--text-primary); line-height:1.45;">
                    ${escapeHtml(sqlErr.raw_error || sqlErr.message || "")}
                </p>
                ${
                    sqlErr.hint
                        ? `<div style="font-size:12px; color:var(--text-secondary); line-height:1.45;">
                               <strong>${escapeHtml(t("errHintLabel", lang))}</strong><br>
                               ${escapeHtml(sqlErr.hint)}
                           </div>`
                        : ""
                }
                ${
                    sqlErr.statement
                        ? `<div>
                               <div style="font-size:11.5px; color:var(--text-muted); margin-bottom:4px;">${escapeHtml(t("errStmtLabel", lang))}</div>
                               <pre class="inspector-error-code">${escapeHtml(sqlErr.statement)}</pre>
                           </div>`
                        : ""
                }
                <button type="button" id="btn-jump-sql-error-line" class="btn btn-primary btn-sm">
                    ${escapeHtml(t("errJumpBtn", lang))} (${escapeHtml(t("errLinePrefix", lang))} ${realLine})
                </button>
            </div>
        `;

        const btnJump = document.getElementById("btn-jump-sql-error-line");
        if (btnJump) {
            btnJump.addEventListener("click", () => {
                activateCenterView("sql");
                activateSQLSubtab("dml");
                if (sqlEditor && typeof sqlEditor.jumpToLine === "function") {
                    sqlEditor.jumpToLine(realLine);
                }
            });
        }
    }

    async function executeSQLQuery(confirmedDangerous = false, targetPage = 1, allowDbSwitch = null, updateMode = false) {
        const textarea = document.getElementById("sql-code-textarea");
        if (!textarea || !state.contract) return;

        let sql = "";
        let startLineOffset = 0;
        let isSelection = false;
        let effectiveUpdateMode = Boolean(updateMode);
        if (confirmedDangerous) {
            sql = state.pendingDangerousSql;
        } else if (allowDbSwitch && state.pendingDbSwitchSql) {
            sql = state.pendingDbSwitchSql;
            effectiveUpdateMode = Boolean(state.pendingDbSwitchUpdateMode);
        } else if (targetPage > 1 && state.sqlResults.lastSql) {
            sql = state.sqlResults.lastSql;
        } else if (sqlEditor && typeof sqlEditor.getSelectedOrAllText === "function") {
            const picked = sqlEditor.getSelectedOrAllText();
            sql = picked.text;
            isSelection = picked.isSelection;
            startLineOffset = picked.startLineOffset;
        } else {
            sql = textarea.value.trim();
        }
        if (!sql) return;
        if (isSelection) {
            showToast(t("errSelectionNotice", state.lang || "es"));
        }

        try {
            const res = await apiFetch("/api/query/execute", {
                method: "POST",
                body: JSON.stringify({
                    db_name: state.contract.db_name,
                    sql: sql,
                    confirmed_dangerous: confirmedDangerous,
                    allow_db_switch: allowDbSwitch,
                    update_mode: effectiveUpdateMode,
                    page: targetPage,
                    page_size: state.sqlResults.pageSize || 100,
                }),
            });

            if (res.requires_db_switch_confirm) {
                state.pendingDbSwitchSql = sql;
                state.pendingDbSwitchUpdateMode = effectiveUpdateMode;
                openDbSwitchModal(res);
                return;
            }
            state.pendingDbSwitchSql = null;
            state.pendingDbSwitchUpdateMode = false;
            state.sqlResults.lastSql = sql;
            state.sqlResults.page = res.page || 1;
            state.sqlResults.totalPages = res.total_pages || 1;
            state.sqlResults.columns = res.columns || [];
            state.sqlResults.rows = res.rows || [];

            if (res.tutor_breakdown) {
                tutorCtrl.renderSQLBreakdown(res.tutor_breakdown);
            }

            if (res.blocked_by_shield) {
                state.pendingDangerousSql = sql;
                openDisasterShieldModal(res.shield_report);
                return;
            }

            if (res.schema_updated && res.schema_contract) {
                state.activeDbName = res.active_db_name || state.activeDbName;
                state.contract = res.schema_contract;
                if (res.ddl_previews) state.ddlPreviews = res.ddl_previews;
                if (res.databases) state.databases = res.databases;
                syncAllViews();
                await saveProjectBundle(true);
                if (res.update_strategy === "migrate_preserve_data") {
                    showToast("BD actualizada migrando el esquema y preservando tus datos (backup .db.bak creado).");
                } else if (res.update_strategy === "clean_rebuild") {
                    showToast("BD reconstruida limpiamente con tu script (backup .db.bak creado y carpeta sincronizada).");
                } else if (res.switched_db) {
                    showToast(`Base de datos activa: ${res.switched_db}.db (Esquema, Lienzo ER y carpeta sincronizados).`);
                } else {
                    showToast("Cambios DDL aplicados y sincronizados con el Lienzo ER, Auditor y carpeta del proyecto.");
                }
            } else {
                await refreshDatabasesList();
            }

            if (sqlEditor && typeof sqlEditor.clearErrorLine === "function") {
                sqlEditor.clearErrorLine();
            }
            renderSQLQueryResults(res);
        } catch (err) {
            const banner = document.getElementById("sql-explain-banner");
            const metrics = document.getElementById("sql-execution-metrics");
            const thead = document.getElementById("sql-results-thead");
            const tbody = document.getElementById("sql-results-tbody");
            const sqlErr = err.sqlError || {
                line: 1,
                message: err.message,
                raw_error: err.message,
                statement: sql.slice(0, 220),
                hint: "",
                rolled_back: false,
            };
            const realLine = Math.max(1, Number(sqlErr.line || 1) + startLineOffset);
            const displayMsg =
                startLineOffset > 0 && sqlErr.raw_error
                    ? `Error SQL (${t("errLinePrefix", state.lang)} ${realLine}): ${sqlErr.raw_error}`
                    : err.message;

            if (sqlEditor && typeof sqlEditor.setErrorLine === "function") {
                sqlEditor.setErrorLine(realLine);
            }

            if (metrics) {
                metrics.textContent = `${t("errLinePrefix", state.lang)} ${realLine} · Error`;
            }
            if (banner) {
                const isAlreadyExistsErr = /already\s+exists|ya\s+existe/i.test(String(sqlErr.raw_error || displayMsg || ""));
                const updateBtnLabel =
                    state.lang === "en" ? "Update DB with this script" : "Actualizar BD con este script";
                banner.innerHTML = `
                    <div class="sql-error-banner-card">
                        <div class="sql-error-banner-top">
                            <span class="inspector-error-badge">ERROR SQL · ${escapeHtml(t("errLinePrefix", state.lang))} ${realLine}</span>
                            ${
                                sqlErr.rolled_back
                                    ? `<span class="inspector-rollback-pill">${escapeHtml(t("errRollbackBadge", state.lang))}</span>`
                                    : ""
                            }
                            ${
                                isAlreadyExistsErr
                                    ? `<button type="button" id="btn-banner-update-db" class="btn btn-primary btn-xs" style="margin-left:auto;">${escapeHtml(updateBtnLabel)}</button>`
                                    : ""
                            }
                            <button type="button" id="btn-banner-jump-err" class="btn-xs" ${isAlreadyExistsErr ? "" : 'style="margin-left:auto;"'}>
                                ${escapeHtml(t("errJumpBtn", state.lang))} &rarr;
                            </button>
                        </div>
                        <div class="sql-error-banner-msg">${escapeHtml(sqlErr.raw_error || displayMsg)}</div>
                        ${
                            sqlErr.hint
                                ? `<div class="sql-error-banner-hint"><strong>${escapeHtml(t("errHintLabel", state.lang))}</strong> ${escapeHtml(sqlErr.hint)}</div>`
                                : ""
                        }
                    </div>
                `;
                document.getElementById("btn-banner-update-db")?.addEventListener("click", () => {
                    executeSQLQuery(false, 1, null, true);
                });
                document.getElementById("btn-banner-jump-err")?.addEventListener("click", () => {
                    if (sqlEditor && typeof sqlEditor.jumpToLine === "function") {
                        sqlEditor.jumpToLine(realLine);
                    }
                });
            }
            if (thead) thead.innerHTML = "";
            if (tbody) {
                tbody.innerHTML = `<tr><td style="padding:14px 18px; color:var(--text-secondary); white-space:normal;">${escapeHtml(
                    sqlErr.statement || displayMsg
                )}</td></tr>`;
            }
            renderInspectorSQLError(sqlErr, startLineOffset);
            showToast(displayMsg);
        }
    }

    function renderSQLQueryResults(res) {
        const banner = document.getElementById("sql-explain-banner");
        const metrics = document.getElementById("sql-execution-metrics");
        const thead = document.getElementById("sql-results-thead");
        const tbody = document.getElementById("sql-results-tbody");

        if (metrics) {
            const pageNote =
                (res.total_pages || 1) > 1
                    ? ` · Pág. ${res.page || 1}/${res.total_pages}`
                    : "";
            metrics.textContent = `${res.row_count} filas${pageNote} · ${res.elapsed_ms} ms`;
        }

        const pagWrap = document.getElementById("sql-results-pagination");
        const pagInd = document.getElementById("sql-page-indicator");
        const btnExpCsv = document.getElementById("btn-sql-export-csv");
        const btnExpJson = document.getElementById("btn-sql-export-json");
        const hasRows = (res.columns || []).length > 0 && (res.rows || []).length > 0;
        if (pagWrap) {
            pagWrap.classList.toggle("hidden", (res.total_pages || 1) <= 1);
        }
        if (pagInd) {
            pagInd.textContent = `Pág. ${res.page || 1} / ${res.total_pages || 1}`;
        }
        if (btnExpCsv) btnExpCsv.classList.toggle("hidden", !hasRows);
        if (btnExpJson) btnExpJson.classList.toggle("hidden", !hasRows);

        if (banner) {
            const plans = res.explain_plan || [];
            const recs = res.index_recommendations || [];
            let html = "";

            if (plans.length > 0) {
                const planSteps = plans.map((p) => escapeHtml(p.detail)).join(" -> ");
                html += `<div style="font-family:var(--font-mono); font-size:12px; color:var(--text-secondary);"><strong>EXPLAIN QUERY PLAN:</strong> ${planSteps}</div>`;
            }

            recs.forEach((rec) => {
                html += `
                    <div class="explain-rec-row">
                        <span>${escapeHtml(rec.message)}</span>
                        ${
                            rec.column
                                ? `<button type="button" class="btn btn-primary btn-sm" data-create-idx-tbl="${escapeHtml(
                                      rec.table
                                  )}" data-create-idx-col="${escapeHtml(rec.column)}">
                                    Crear Índice ${escapeHtml(rec.index_name)}
                                  </button>`
                                : ""
                        }
                    </div>
                `;
            });

            banner.innerHTML = html;

            banner.querySelectorAll("[data-create-idx-tbl]").forEach((btn) => {
                btn.addEventListener("click", async () => {
                    const tbl = btn.getAttribute("data-create-idx-tbl");
                    const col = btn.getAttribute("data-create-idx-col");
                    try {
                        const idxRes = await apiFetch("/api/index/create", {
                            method: "POST",
                            body: JSON.stringify({
                                db_name: state.contract.db_name,
                                table_name: tbl,
                                column_name: col,
                                schema_contract: state.contract,
                            }),
                        });
                        state.contract = idxRes.schema_contract;
                        state.ddlPreviews = idxRes.ddl_previews;
                        syncAllViews();
            erCanvas.fitToViewport();
                        showToast(`Índice '${idxRes.index_name}' creado en SQLite. Re-ejecutando consulta...`);
                        await executeSQLQuery(false);
                    } catch (err) {
                        showToast(err.message);
                    }
                });
            });
        }

        if (!thead || !tbody) return;
        const cols = res.columns || [];
        if (cols.length === 0) {
            thead.innerHTML = "";
            const logLines = (res.execution_log || []).length > 0
                ? res.execution_log.map((l) => `<div>${escapeHtml(l)}</div>`).join("")
                : `<div>Operación ejecutada correctamente. Filas afectadas: ${res.row_count} (${res.elapsed_ms} ms).</div>`;
            tbody.innerHTML = `<tr><td style="padding:16px; color:var(--accent-emerald); white-space:normal; line-height:1.6;">${logLines}</td></tr>`;
            return;
        }

        thead.innerHTML = `<tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`;
        tbody.innerHTML = (res.rows || [])
            .map(
                (r) =>
                    `<tr>${cols
                        .map((c) => {
                            const v = r[c];
                            if (v === null || v === undefined) {
                                return '<td><span class="cell-null">NULL</span></td>';
                            }
                            const cls = typeof v === "number" ? ' class="cell-num"' : "";
                            return `<td${cls}>${escapeHtml(v)}</td>`;
                        })
                        .join("")}</tr>`
            )
            .join("");
    }

    function openDisasterShieldModal(report) {
        const modal = document.getElementById("disaster-shield-modal");
        if (!modal) return;
        document.getElementById("shield-modal-title").textContent = report.title || "Ejecución Interceptada";
        document.getElementById("shield-modal-reason").textContent = report.reason || "";
        document.getElementById("shield-affected-rows").textContent = String(report.affected_rows || 0);
        document.getElementById("shield-dependent-rows").textContent = String(report.total_dependent_rows || 0);
        document.getElementById("shield-safe-sql").textContent = report.safe_alternative || "";

        const depList = document.getElementById("shield-dependencies-list");
        const deps = report.dependent_tables || [];
        if (depList) {
            if (deps.length === 0) {
                depList.innerHTML = "";
            } else {
                depList.innerHTML = `
                    <div class="inspector-card">
                        <strong style="font-size:12px;">Impacto en Tablas Relacionadas por Clave Foránea:</strong>
                        ${deps
                            .map(
                                (d) =>
                                    `<div style="font-size:12px; color:var(--text-secondary);">• Tabla hija <code>${escapeHtml(
                                        d.child_table
                                    )}.${escapeHtml(d.fk_column)}</code>: <strong>${
                                        d.dependent_rows
                                    } registros dependientes</strong> (Política: <code>ON DELETE ${escapeHtml(
                                        d.on_delete_policy
                                    )}</code>)</div>`
                            )
                            .join("")}
                    </div>
                `;
            }
        }

        modal.classList.remove("hidden");
    }

    /* ======================================================================
       Eventos Globales, Vistas, Modales y Divisores Redimensionables
       ====================================================================== */
    function setMode(mode, silent = false) {
        state.mode = mode;
        writeStorage(STORAGE_KEYS.mode, mode);
        document.body.setAttribute("data-app-mode", mode);
        const modeEl = document.getElementById("status-mode-label");
        if (modeEl) modeEl.textContent = mode === "tutor" ? "Modo Tutor" : "Modo Estándar";
        document.getElementById("btn-mode-standard").classList.toggle("active", mode === "standard");
        document.getElementById("btn-mode-tutor").classList.toggle("active", mode === "tutor");
        tutorCtrl.setTutorMode(mode === "tutor", state.contract, state.selectedElement);
        renderAuditorAlerts();

        if (mode === "standard") {
            // Ocultar pestañas exclusivas del Modo Tutor si estaban abiertas
            const activeLeft = document.querySelector("[data-left-tab].active");
            if (activeLeft && activeLeft.getAttribute("data-left-tab") === "tutor-challenges") {
                const defaultLeft = document.querySelector('[data-left-tab="explorer-tree"]');
                if (defaultLeft) defaultLeft.click();
            }
            const activeRight = document.querySelector("[data-right-tab].active");
            if (activeRight && activeRight.getAttribute("data-right-tab") === "tutor") {
                activateRightTab("auditor");
            }
        } else {
            refreshLiveSQLDecomposition();
            if (!silent) {
                showToast("Modo Tutor activado: retos guiados, desglosador SQL y lecciones Antes/Después habilitados.");
            }
        }
    }

    function activateCenterView(viewName) {
        document.querySelectorAll("[data-center-view]").forEach((btn) => {
            btn.classList.toggle("active", btn.getAttribute("data-center-view") === viewName);
        });
        document.getElementById("view-canvas").classList.toggle("active", viewName === "canvas");
        const relPane = document.getElementById("view-relational");
        if (relPane) relPane.classList.toggle("active", viewName === "relational");
        const structPane = document.getElementById("view-structure");
        if (structPane) structPane.classList.toggle("active", viewName === "structure");
        document.getElementById("view-explorer").classList.toggle("active", viewName === "explorer");
        document.getElementById("view-sql").classList.toggle("active", viewName === "sql");

        if (viewName === "relational" && relDiagram && state.contract) {
            relDiagram.render(state.contract);
            relDiagramDirty = false;
            setTimeout(() => relDiagram.fitToViewport(), 30);
        }
        if (viewName === "structure" && structureDesigner && state.contract) {
            structureDesigner.setContract(state.contract, state.lang);
        }
        if (viewName === "explorer" && state.contract && state.contract.is_deployed) {
            loadExplorerTableRows();
        }
        if (viewName === "sql") {
            activateSQLSubtab(state.activeSqlSubtab || "ddl");
        }
    }

    function activateRightTab(tabName) {
        const validTab = ["auditor", "inspector", "tutor"].includes(tabName) ? tabName : "auditor";
        document.querySelectorAll("[data-right-tab]").forEach((btn) => {
            btn.classList.toggle("active", btn.getAttribute("data-right-tab") === validTab);
        });
        ["auditor", "inspector", "tutor"].forEach((t) => {
            const el = document.getElementById(`right-tab-${t}`);
            if (el) el.classList.toggle("active", t === validTab);
        });
    }

    function bindGlobalControls() {
        document.getElementById("btn-mode-standard").addEventListener("click", () => setMode("standard"));
        document.getElementById("btn-mode-tutor").addEventListener("click", () => setMode("tutor"));

        document.getElementById("btn-theme-toggle").addEventListener("click", () => {
            state.theme = state.theme === "dark" ? "light" : "dark";
            document.documentElement.setAttribute("data-theme", state.theme);
            writeStorage(STORAGE_KEYS.theme, state.theme);
            const themeEl = document.getElementById("status-theme-label");
            if (themeEl) themeEl.textContent = state.theme === "light" ? "Tema Claro" : "Tema Oscuro";
        });

        const btnLangToggle = document.getElementById("btn-lang-toggle");
        if (btnLangToggle) {
            btnLangToggle.addEventListener("click", () => {
                state.lang = state.lang === "en" ? "es" : "en";
                writeStorage(LANG_STORAGE_KEY, state.lang);
                applyLanguageToDOM(state.lang);
                syncRelDiagToolbarButtons();
                if (relDiagram && state.contract) {
                    relDiagram.render(state.contract);
                }
                renderInspectorEditor();
                showToast(state.lang === "en" ? "Language switched to English." : "Idioma cambiado a Español.");
            });
        }

        const statusAudBtn = document.getElementById("status-auditor-btn");
        if (statusAudBtn) {
            statusAudBtn.addEventListener("click", () => {
                const rightPanel = document.getElementById("right-panel");
                const rightResizer = document.getElementById("resizer-right");
                if (rightPanel) rightPanel.classList.remove("panel-collapsed");
                if (rightResizer) rightResizer.classList.remove("panel-collapsed");
                activateRightTab("auditor");
            });
        }

        const toggleNlpBar = (forceHidden = null) => {
            const bar = document.getElementById("nlp-command-bar");
            const btn = document.getElementById("btn-toggle-nlp-bar");
            if (!bar) return;
            const shouldHide = forceHidden !== null ? forceHidden : !bar.classList.contains("hidden");
            bar.classList.toggle("hidden", shouldHide);
            document.body.classList.toggle("nlp-collapsed", shouldHide);
            if (btn) {
                btn.classList.toggle("active", !shouldHide);
                btn.setAttribute("aria-expanded", String(!shouldHide));
            }
            if (!shouldHide) {
                const promptEl = document.getElementById("nlp-prompt-input");
                if (promptEl) promptEl.focus();
            }
        };

        document.getElementById("btn-toggle-nlp-bar").addEventListener("click", () => toggleNlpBar());
        const btnCloseNlp = document.getElementById("btn-close-nlp-bar");
        if (btnCloseNlp) {
            btnCloseNlp.addEventListener("click", () => toggleNlpBar(true));
        }

        document.getElementById("project-select").addEventListener("change", (e) => {
            const val = e.target.value;
            if (val) loadDatabaseProject(val);
        });

        document.getElementById("btn-run-nlp-inference").addEventListener("click", () => runNLPInference());
        document.getElementById("btn-approve-deploy").addEventListener("click", () => approveAndDeploySchema());

        document.getElementById("btn-generate-mock").addEventListener("click", async () => {
            if (!state.contract) return;
            if (!state.contract.is_deployed) {
                await approveAndDeploySchema();
                return;
            }
            try {
                const res = await apiFetch(
                    `/api/databases/${encodeURIComponent(state.contract.db_name)}/mock`,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            db_name: state.contract.db_name,
                            rows_per_table: 10,
                        }),
                    }
                );
                state.databases = res.databases || state.databases;
                renderDatabasesSidebar();
                await loadExplorerTableRows();
                showToast(`Mock Data generado: +${res.total_inserted} registros sintéticos coherentes insertados.`);
            } catch (err) {
                showToast(err.message);
            }
        });

        // Plantillas NLP rápidas
        document.querySelectorAll("[data-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const key = btn.getAttribute("data-preset");
                const preset = NLP_PRESETS[key];
                if (!preset) return;
                document.getElementById("nlp-prompt-input").value = preset.text;
                document.getElementById("nlp-db-name-input").value = preset.db_name;
                runNLPInference();
            });
        });

        // Pestañas del panel izquierdo
        document.querySelectorAll("[data-left-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.getAttribute("data-left-tab");
                document.querySelectorAll("[data-left-tab]").forEach((b) =>
                    b.classList.toggle("active", b === btn)
                );
                ["explorer-tree", "tutor-challenges", "version-history"].forEach((t) => {
                    const pane = document.getElementById(`left-tab-${t}`);
                    if (pane) pane.classList.toggle("active", t === target);
                });
            });
        });

        // Pestañas centrales
        document.querySelectorAll("[data-center-view]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activateCenterView(btn.getAttribute("data-center-view"));
            });
        });

        // Pestañas del panel derecho
        document.querySelectorAll("[data-right-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activateRightTab(btn.getAttribute("data-right-tab"));
            });
        });

        document.getElementById("btn-telemetry-alerts").addEventListener("click", () => {
            const rightPanel = document.getElementById("right-panel");
            const rightResizer = document.getElementById("resizer-right");
            if (rightPanel) rightPanel.classList.remove("panel-collapsed");
            if (rightResizer) rightResizer.classList.remove("panel-collapsed");
            activateRightTab("auditor");
        });

        // Botones para plegar/desplegar paneles laterales en pantalla dividida
        const btnToggleLeft = document.getElementById("btn-toggle-left-panel");
        const btnToggleRight = document.getElementById("btn-toggle-right-panel");
        if (btnToggleLeft) {
            btnToggleLeft.addEventListener("click", () => {
                document.getElementById("left-panel").classList.toggle("panel-collapsed");
                document.getElementById("resizer-left").classList.toggle("panel-collapsed");
                setTimeout(() => erCanvas.fitToViewport(), 40);
            });
        }
        if (btnToggleRight) {
            btnToggleRight.addEventListener("click", () => {
                document.getElementById("right-panel").classList.toggle("panel-collapsed");
                document.getElementById("resizer-right").classList.toggle("panel-collapsed");
                setTimeout(() => erCanvas.fitToViewport(), 40);
            });
        }

        // Sub-pestañas del Editor SQL Dual (Estructura DDL vs Consultas DML)
        document.querySelectorAll("[data-sql-subtab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activateSQLSubtab(btn.getAttribute("data-sql-subtab"));
            });
        });

        // Controles de la Vista Diagrama Relacional (Conceptual Chen <-> Paso a Tablas)
        document.querySelectorAll("[data-reldiag-mode]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const mode = btn.getAttribute("data-reldiag-mode");
                document.querySelectorAll("[data-reldiag-mode]").forEach((b) =>
                    b.classList.toggle("active", b === btn)
                );
                if (relDiagram) relDiagram.setSubmode(mode);
                syncRelDiagToolbarButtons();
            });
        });

        const btnRelToggleAttrs = document.getElementById("btn-reldiag-toggle-attrs");
        if (btnRelToggleAttrs) {
            btnRelToggleAttrs.addEventListener("click", () => {
                if (!relDiagram) return;
                relDiagram.toggleAttributes();
                syncRelDiagToolbarButtons();
            });
        }
        const btnRelToggleWeakFk = document.getElementById("btn-reldiag-toggle-weakfk");
        if (btnRelToggleWeakFk) {
            btnRelToggleWeakFk.addEventListener("click", () => {
                if (!relDiagram) return;
                relDiagram.toggleWeakFkAttrs();
                syncRelDiagToolbarButtons();
            });
        }
        const btnRelTogglePhys = document.getElementById("btn-reldiag-toggle-physical");
        if (btnRelTogglePhys) {
            btnRelTogglePhys.addEventListener("click", () => {
                if (!relDiagram) return;
                relDiagram.togglePhysicalDetails();
                syncRelDiagToolbarButtons();
            });
        }
        const btnRelReset = document.getElementById("btn-reldiag-reset");
        if (btnRelReset) btnRelReset.addEventListener("click", () => relDiagram && relDiagram.resetLayout());
        const btnRelSvg = document.getElementById("btn-reldiag-export-svg");
        if (btnRelSvg) btnRelSvg.addEventListener("click", () => relDiagram && relDiagram.exportSVG());
        const btnRelPng = document.getElementById("btn-reldiag-export-png");
        if (btnRelPng) btnRelPng.addEventListener("click", () => relDiagram && relDiagram.exportPNG());
        const btnRelZOut = document.getElementById("btn-reldiag-zoom-out");
        if (btnRelZOut) btnRelZOut.addEventListener("click", () => relDiagram && relDiagram.setZoom(relDiagram.zoom - 0.15));
        const btnRelZIn = document.getElementById("btn-reldiag-zoom-in");
        if (btnRelZIn) btnRelZIn.addEventListener("click", () => relDiagram && relDiagram.setZoom(relDiagram.zoom + 0.15));
        const btnRelFit = document.getElementById("btn-reldiag-fit");
        if (btnRelFit) btnRelFit.addEventListener("click", () => relDiagram && relDiagram.fitToViewport());

        // Selector de dialecto DDL
        document.querySelectorAll("[data-dialect]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.activeDialect = btn.getAttribute("data-dialect");
                document.querySelectorAll("[data-dialect]").forEach((b) =>
                    b.classList.toggle("active", b === btn)
                );
                renderDDLPreview();
            });
        });

        const btnToggleDdlStyle = document.getElementById("btn-toggle-ddl-style");
        if (btnToggleDdlStyle) {
            btnToggleDdlStyle.addEventListener("click", async () => {
                if (!state.contract) return;
                state.contract.ddl_style =
                    state.contract.ddl_style === "idempotent" ? "standard" : "idempotent";
                await handleLocalSchemaMutation(state.contract, true, true);
                showToast(
                    state.contract.ddl_style === "idempotent"
                        ? "Modo DDL Idempotente activado (con IF NOT EXISTS)."
                        : "Modo DDL Estándar activado (limpio sin IF NOT EXISTS)."
                );
            });
        }

        const btnApplyDdlEdits = document.getElementById("btn-apply-ddl-edits");
        if (btnApplyDdlEdits) {
            btnApplyDdlEdits.addEventListener("click", () => applyDDLEditsToSchema());
        }

        const btnCopyDdl = document.getElementById("btn-copy-ddl");
        if (btnCopyDdl) {
            btnCopyDdl.addEventListener("click", () => {
                const ddl =
                    (ddlEditor && ddlEditor.getValue()) ||
                    state.ddlPreviews[state.activeDialect] ||
                    "";
                navigator.clipboard.writeText(ddl).then(() => {
                    showToast(`Código DDL (${state.activeDialect.toUpperCase()}) copiado al portapapeles.`);
                });
            });
        }

        const btnDownloadDdl = document.getElementById("btn-download-ddl");
        if (btnDownloadDdl) {
            btnDownloadDdl.addEventListener("click", () => downloadDDLScript());
        }

        const btnExportFullSql = document.getElementById("btn-export-full-sql");
        if (btnExportFullSql) {
            btnExportFullSql.addEventListener("click", () => exportFullDatabaseSQL());
        }

        // Añadir nueva tabla desde el lienzo o barra lateral
        const addTableHandler = () => {
            if (!state.contract) return;
            const idx = state.contract.tables.length + 1;
            const newName = `nueva_entidad_${idx}`;
            const newTbl = {
                name: newName,
                description: "Tabla añadida visualmente en el lienzo ER",
                is_associative: false,
                is_historical: false,
                position_x: 100 + (idx % 3) * 320,
                position_y: 100 + Math.floor(idx / 3) * 260,
                columns: [
                    {
                        name: "id",
                        data_type: "INTEGER",
                        nullable: false,
                        is_pk: true,
                        is_fk: false,
                        is_unique: false,
                        auto_increment: true,
                        description: "Identificador único subrogado",
                        tutor_explanation: "Clave primaria autoincremental.",
                    },
                    {
                        name: "nombre",
                        data_type: "VARCHAR",
                        length: 150,
                        nullable: false,
                        is_pk: false,
                        is_fk: false,
                        is_unique: false,
                        auto_increment: false,
                        description: "Nombre descriptivo",
                        tutor_explanation: "Atributo nominal principal.",
                    },
                ],
                indexes: [],
                tutor_explanation: `Entidad '${newName}' creada directamente en el lienzo.`,
            };
            state.contract.tables.push(newTbl);
            state.selectedElement = { type: "table", table: newName, data: newTbl };
            activateRightTab("inspector");
            handleLocalSchemaMutation(state.contract, true);
        };

        const btnCanvasAddTable = document.getElementById("btn-canvas-add-table");
        if (btnCanvasAddTable) btnCanvasAddTable.addEventListener("click", addTableHandler);

        const btnCanvasAddView = document.getElementById("btn-canvas-add-view");
        if (btnCanvasAddView) {
            btnCanvasAddView.addEventListener("click", () => {
                if (!state.contract) return;
                if (!Array.isArray(state.contract.views)) {
                    state.contract.views = [];
                }
                const vIdx = state.contract.views.length + 1;
                const baseTbl = state.contract.tables[0] ? state.contract.tables[0].name : "tabla";
                const baseCols =
                    state.contract.tables[0] && state.contract.tables[0].columns && state.contract.tables[0].columns.length > 0
                        ? state.contract.tables[0].columns.slice(0, 3).map((c) => c.name)
                        : ["*"];
                const newViewName = `vista_${baseTbl}_${vIdx}`;
                const newVw = {
                    name: newViewName,
                    select_sql: `SELECT ${baseCols.join(", ")}\nFROM ${baseTbl}`,
                    columns: baseCols[0] === "*" ? [] : baseCols,
                    description: `Vista virtual sobre ${baseTbl}`,
                    position_x: 100 + ((vIdx - 1) % 3) * 300,
                    position_y: 420 + Math.floor((vIdx - 1) / 3) * 180,
                    tutor_explanation: "Tabla virtual de solo lectura calculada dinámicamente a partir de una consulta SELECT.",
                };
                state.contract.views.push(newVw);
                state.selectedElement = { type: "view", view: newViewName, data: newVw };
                activateRightTab("inspector");
                handleLocalSchemaMutation(state.contract, true);
            });
        }

        const btnCanvasUndo = document.getElementById("btn-canvas-undo");
        const btnCanvasRedo = document.getElementById("btn-canvas-redo");
        if (btnCanvasUndo) btnCanvasUndo.addEventListener("click", () => performSchemaUndo());
        if (btnCanvasRedo) btnCanvasRedo.addEventListener("click", () => performSchemaRedo());

        window.addEventListener("keydown", (e) => {
            const tag = (e.target && e.target.tagName) || "";
            if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
                if (undoManager.canUndo()) {
                    e.preventDefault();
                    performSchemaUndo();
                }
            } else if (
                (e.ctrlKey || e.metaKey) &&
                (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))
            ) {
                if (undoManager.canRedo()) {
                    e.preventDefault();
                    performSchemaRedo();
                }
            }
        });

        document.getElementById("btn-close-fk-popover").addEventListener("click", () => {
            document.getElementById("fk-preview-popover").classList.add("hidden");
        });
    }

    function bindExplorerControls() {
        const btnExpCsv = document.getElementById("btn-explorer-export-csv");
        const btnExpJson = document.getElementById("btn-explorer-export-json");
        const btnExpSql = document.getElementById("btn-explorer-export-sql");
        if (btnExpCsv) btnExpCsv.addEventListener("click", () => exportExplorerTable(state, "csv"));
        if (btnExpJson) btnExpJson.addEventListener("click", () => exportExplorerTable(state, "json"));
        if (btnExpSql) btnExpSql.addEventListener("click", () => exportExplorerTable(state, "sql"));

        const searchInput = document.getElementById("explorer-search-input");
        let timer = null;
        searchInput.addEventListener("input", () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                state.explorer.search = searchInput.value;
                state.explorer.page = 1;
                loadExplorerTableRows();
            }, 220);
        });

        document.getElementById("btn-page-prev").addEventListener("click", () => {
            if (state.explorer.page > 1) {
                state.explorer.page--;
                loadExplorerTableRows();
            }
        });
        document.getElementById("btn-page-next").addEventListener("click", () => {
            if (state.explorer.page < state.explorer.totalPages) {
                state.explorer.page++;
                loadExplorerTableRows();
            }
        });

        const drawer = document.getElementById("explorer-insert-drawer");
        const fieldsBox = document.getElementById("insert-drawer-fields");

        document.getElementById("btn-explorer-add-row").addEventListener("click", () => {
            if (!state.explorer.columns.length) return;
            drawer.classList.remove("hidden");
            document.getElementById("insert-drawer-title").textContent = `Insertar en '${state.explorer.activeTable}'`;
            fieldsBox.innerHTML = state.explorer.columns
                .filter((c) => !(c.is_pk && c.auto_increment))
                .map(
                    (c) => `
                    <div class="form-row">
                        <label>${escapeHtml(c.name)} (${escapeHtml(c.data_type)})</label>
                        <input type="text" class="control-input-sm" data-insert-col="${escapeHtml(
                            c.name
                        )}" placeholder="${c.is_fk ? `ID de ${escapeHtml(c.fk_target_table)}` : ""}">
                    </div>
                `
                )
                .join("");
        });

        document.getElementById("btn-close-insert-drawer").addEventListener("click", () => {
            drawer.classList.add("hidden");
        });

        document.getElementById("btn-confirm-insert-row").addEventListener("click", async () => {
            const values = {};
            fieldsBox.querySelectorAll("[data-insert-col]").forEach((inp) => {
                const k = inp.getAttribute("data-insert-col");
                if (inp.value.trim() !== "") {
                    values[k] = inp.value.trim();
                }
            });
            try {
                await apiFetch("/api/explorer/row", {
                    method: "POST",
                    body: JSON.stringify({
                        db_name: state.contract.db_name,
                        table_name: state.explorer.activeTable,
                        values: values,
                    }),
                });
                drawer.classList.add("hidden");
                showToast("Nuevo registro insertado en SQLite.");
                await loadExplorerTableRows();
            } catch (err) {
                showToast(err.message);
            }
        });
    }

    function updateActiveSQLFilenameUI() {
        const pill = document.getElementById("active-sql-filename");
        if (!pill) return;
        pill.textContent = state.activeSqlFile.filename || "consulta_actual.sql";
        pill.title = state.activeSqlFile.path || "Archivo SQL aún sin guardar en disco";
    }

    async function saveCurrentSQLFile(saveAs = false) {
        const code = sqlEditor ? sqlEditor.getValue() : (document.getElementById("sql-code-textarea")?.value || "");
        try {
            const res = await apiFetch("/api/files/save-sql", {
                method: "POST",
                body: JSON.stringify({
                    content: code,
                    path: state.activeSqlFile.path,
                    filename: state.activeSqlFile.filename || `${state.activeDbName || "script"}.sql`,
                    save_as: saveAs,
                }),
            });
            if (res.saved) {
                state.activeSqlFile = { filename: res.filename, path: res.path };
                updateActiveSQLFilenameUI();
                showToast(`Archivo SQL guardado: ${res.path}`);
            }
        } catch (err) {
            showToast(err.message);
        }
    }

    function bindSQLEditorControls() {
        document.getElementById("btn-execute-sql").addEventListener("click", () => executeSQLQuery(false, 1, null, false));
        const btnUpdateDb = document.getElementById("btn-update-db-sql");
        if (btnUpdateDb) {
            btnUpdateDb.addEventListener("click", () => executeSQLQuery(false, 1, null, true));
        }

        const btnSqlPrev = document.getElementById("btn-sql-page-prev");
        const btnSqlNext = document.getElementById("btn-sql-page-next");
        const btnSqlCsv = document.getElementById("btn-sql-export-csv");
        const btnSqlJson = document.getElementById("btn-sql-export-json");
        if (btnSqlPrev) {
            btnSqlPrev.addEventListener("click", () => {
                if (state.sqlResults.page > 1) executeSQLQuery(false, state.sqlResults.page - 1);
            });
        }
        if (btnSqlNext) {
            btnSqlNext.addEventListener("click", () => {
                if (state.sqlResults.page < state.sqlResults.totalPages) {
                    executeSQLQuery(false, state.sqlResults.page + 1);
                }
            });
        }
        if (btnSqlCsv) btnSqlCsv.addEventListener("click", () => exportSQLResults(state, "csv"));
        if (btnSqlJson) btnSqlJson.addEventListener("click", () => exportSQLResults(state, "json"));

        const btnNewSql = document.getElementById("btn-new-sql-file");
        const btnOpenSql = document.getElementById("btn-open-sql-file");
        const btnSaveSql = document.getElementById("btn-save-sql-file");
        const btnSaveSqlAs = document.getElementById("btn-save-sql-as");

        if (btnNewSql) {
            btnNewSql.addEventListener("click", () => {
                state.activeSqlFile = {
                    filename: `${state.activeDbName || "nuevo"}_script.sql`,
                    path: null,
                };
                updateActiveSQLFilenameUI();
                setSQLCodeValue("-- Nuevo script SQL\n-- Usa Ctrl+Espacio para autocompletar o Ctrl+Enter para ejecutar\n\n");
                const ta = document.getElementById("sql-code-textarea");
                if (ta) ta.focus();
                showToast("Nuevo script SQL creado en blanco.");
            });
        }

        if (btnOpenSql) {
            btnOpenSql.addEventListener("click", async () => {
                try {
                    const res = await apiFetch("/api/files/open-sql", { method: "POST" });
                    if (res.opened) {
                        state.activeSqlFile = { filename: res.filename, path: res.path };
                        updateActiveSQLFilenameUI();
                        setSQLCodeValue(res.content || "");
                        showToast(`Archivo SQL abierto: ${res.filename}`);
                    }
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        if (btnSaveSql) {
            btnSaveSql.addEventListener("click", () => saveCurrentSQLFile(false));
        }
        if (btnSaveSqlAs) {
            btnSaveSqlAs.addEventListener("click", () => saveCurrentSQLFile(true));
        }

        const qbWhereOp = document.getElementById("qb-where-op");
        const qbWhereVal = document.getElementById("qb-where-val");
        if (qbWhereOp && qbWhereVal) {
            qbWhereOp.addEventListener("change", () => {
                const isNullOp = qbWhereOp.value === "IS NULL" || qbWhereOp.value === "IS NOT NULL";
                qbWhereVal.classList.toggle("hidden", isNullOp);
            });
        }

        document.getElementById("btn-apply-guided-sql").addEventListener("click", () => {
            const tbl = document.getElementById("qb-table").value;
            const joinClause = document.getElementById("qb-join").value;
            const whereCol = document.getElementById("qb-where-col").value;
            const whereOp = document.getElementById("qb-where-op").value;
            const whereVal = document.getElementById("qb-where-val").value.trim();
            const groupCol = document.getElementById("qb-group-col")?.value || "";
            const aggFn = document.getElementById("qb-agg-fn")?.value || "";
            const havingRaw = document.getElementById("qb-having-val")?.value.trim() || "";
            const orderCol = document.getElementById("qb-order-col").value;
            const orderDir = document.getElementById("qb-order-dir").value;

            if (!tbl) return;
            const tblObj = ((state.contract && state.contract.tables) || []).find((t) => t.name === tbl);
            const numColObj =
                tblObj &&
                (tblObj.columns || []).find(
                    (c) => !c.is_pk && !c.is_fk && /INT|DEC|NUM|FLOAT|REAL/i.test(c.data_type || "")
                );
            const defaultAggCol = numColObj ? `${tbl}.${numColObj.name}` : orderCol || `${tbl}.id`;

            let selectExpr = "*";
            let aggAliasExpr = "COUNT(*)";
            if (aggFn === "COUNT(*)") {
                aggAliasExpr = "COUNT(*)";
                selectExpr = groupCol ? `${groupCol}, COUNT(*) AS total` : `COUNT(*) AS total`;
            } else if (aggFn) {
                aggAliasExpr = `${aggFn}(${defaultAggCol})`;
                selectExpr = groupCol
                    ? `${groupCol}, ${aggAliasExpr} AS resultado`
                    : `${aggAliasExpr} AS resultado`;
            } else if (groupCol) {
                selectExpr = `${groupCol}, COUNT(*) AS total`;
                aggAliasExpr = "COUNT(*)";
            }

            const lines = [`SELECT ${selectExpr}`, `FROM ${tbl}`];
            if (joinClause) lines.push(joinClause);
            if (whereCol && (whereOp === "IS NULL" || whereOp === "IS NOT NULL")) {
                lines.push(`WHERE ${whereCol} ${whereOp}`);
            } else if (whereCol && whereVal) {
                const escapedSqlVal = whereVal.replace(/'/g, "''");
                const formattedVal =
                    whereOp === "LIKE"
                        ? `'%${escapedSqlVal}%'`
                        : /^-?\d+(\.\d+)?$/.test(whereVal)
                        ? whereVal
                        : `'${escapedSqlVal}'`;
                lines.push(`WHERE ${whereCol} ${whereOp} ${formattedVal}`);
            }
            if (groupCol) {
                lines.push(`GROUP BY ${groupCol}`);
                if (havingRaw) {
                    const hv = /^(COUNT|SUM|AVG|MIN|MAX)\b/i.test(havingRaw)
                        ? havingRaw
                        : `${aggAliasExpr} ${havingRaw}`;
                    lines.push(`HAVING ${hv}`);
                }
            }
            if (orderCol) {
                lines.push(`ORDER BY ${orderCol} ${orderDir}`);
            } else if (groupCol && (aggFn || havingRaw)) {
                lines.push(`ORDER BY ${aggFn === "COUNT(*)" || !aggFn ? "total" : "resultado"} ${orderDir}`);
            }
            lines.push(`LIMIT 25;`);
            setSQLCodeValue(lines.join("\n"));
            refreshLiveSQLDecomposition();
            executeSQLQuery(false);
        });

        // Presets de consultas SQL
        document.querySelectorAll("[data-sql-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const preset = btn.getAttribute("data-sql-preset");
                const tables = (state.contract && state.contract.tables) || [];
                const firstTbl = tables[0] ? tables[0].name : "clientes";

                if (preset === "join_complete") {
                    if (state.contract.db_name === "taller_mecanico") {
                        setSQLCodeValue(
                            "SELECT c.nombre AS cliente, v.matricula, v.marca, r.codigo AS orden, r.total\nFROM clientes c\nINNER JOIN vehiculos v ON c.id = v.cliente_id\nINNER JOIN reparaciones r ON v.id = r.vehiculo_id\nORDER BY r.total DESC\nLIMIT 20;"
                        );
                    } else if (state.contract.relations && state.contract.relations.length > 0) {
                        const r = state.contract.relations[0];
                        setSQLCodeValue(
                            `SELECT a.*, b.*\nFROM ${r.target_table} a\nINNER JOIN ${r.source_table} b ON a.${r.target_column} = b.${r.source_column}\nLIMIT 20;`
                        );
                    }
                    executeSQLQuery(false);
                } else if (preset === "group_summary") {
                    if (state.contract.db_name === "taller_mecanico") {
                        setSQLCodeValue(
                            "SELECT c.nombre AS cliente, COUNT(v.id) AS total_vehiculos\nFROM clientes c\nLEFT JOIN vehiculos v ON c.id = v.cliente_id\nGROUP BY c.nombre\nORDER BY total_vehiculos DESC;"
                        );
                    } else {
                        setSQLCodeValue(`SELECT COUNT(*) AS total_registros\nFROM ${firstTbl};`);
                    }
                    executeSQLQuery(false);
                } else if (preset === "full_scan_test") {
                    if (state.contract.db_name === "taller_mecanico") {
                        setSQLCodeValue(
                            "SELECT * FROM vehiculos WHERE marca = 'Toyota' ORDER BY kilometraje DESC;"
                        );
                    } else {
                        const secondCol =
                            tables[0] && tables[0].columns[1] ? tables[0].columns[1].name : "id";
                        setSQLCodeValue(`SELECT * FROM ${firstTbl} WHERE ${secondCol} IS NOT NULL;`);
                    }
                    executeSQLQuery(false);
                } else if (preset === "disaster_delete") {
                    setSQLCodeValue(`DELETE FROM ${firstTbl};`);
                    executeSQLQuery(false);
                }
            });
        });
    }

    function bindRelationModal() {
        const modal = document.getElementById("relation-builder-modal");
        const parentSel = document.getElementById("rel-parent-table");
        const childSel = document.getElementById("rel-child-table");

        document.getElementById("btn-canvas-add-relation").addEventListener("click", () => {
            if (!state.contract || state.contract.tables.length < 2) {
                showToast("Se necesitan al menos 2 tablas en el lienzo para crear una relación.");
                return;
            }
            const opts = state.contract.tables
                .map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`)
                .join("");
            parentSel.innerHTML = opts;
            childSel.innerHTML = opts;
            if (state.contract.tables.length > 1) {
                childSel.selectedIndex = 1;
            }
            modal.classList.remove("hidden");
        });

        const closeModal = () => modal.classList.add("hidden");
        document.getElementById("btn-close-rel-modal").addEventListener("click", closeModal);
        document.getElementById("btn-cancel-rel-modal").addEventListener("click", closeModal);

        document.getElementById("btn-confirm-rel-modal").addEventListener("click", () => {
            const parentName = parentSel.value;
            const childName = childSel.value;
            const card = document.getElementById("rel-cardinality").value;
            const onDel = document.getElementById("rel-on-delete").value;

            if (parentName === childName) {
                showToast("Selecciona dos tablas distintas para vincular.");
                return;
            }

            const resolvePkMeta = (tblName) => {
                const tObj = (state.contract.tables || []).find((t) => t.name === tblName);
                const pkCol = tObj
                    ? (tObj.columns || []).find((c) => c.is_pk) || (tObj.columns || [])[0]
                    : null;
                return {
                    name: pkCol ? pkCol.name : "id",
                    data_type: pkCol ? pkCol.data_type || "INTEGER" : "INTEGER",
                    length: pkCol && pkCol.length ? pkCol.length : null,
                };
            };
            const parentPk = resolvePkMeta(parentName);
            const childPk = resolvePkMeta(childName);

            if (card === "N:M") {
                const leftSing = parentName.replace(/es$/, "").replace(/s$/, "");
                const rightSing = childName.replace(/es$/, "").replace(/s$/, "");
                const assocName = `${leftSing}_${childName}`;
                const leftFk = `${leftSing}_${parentPk.name}`;
                const rightFk = `${rightSing}_${childPk.name}`;

                if (!state.contract.tables.some((t) => t.name === assocName)) {
                    state.contract.tables.push({
                        name: assocName,
                        description: `Tabla asociativa intermedia que resuelve la relación N:M entre '${parentName}' y '${childName}'.`,
                        is_associative: true,
                        is_historical: false,
                        position_x: 160,
                        position_y: 310,
                        columns: [
                            {
                                name: "id",
                                data_type: "INTEGER",
                                nullable: false,
                                is_pk: true,
                                is_fk: false,
                                is_unique: false,
                                auto_increment: true,
                                description: `Identificador único de ${assocName}`,
                                tutor_explanation: "Clave primaria subrogada de la tabla intermedia.",
                            },
                            {
                                name: leftFk,
                                data_type: parentPk.data_type,
                                length: parentPk.length,
                                nullable: false,
                                is_pk: false,
                                is_fk: true,
                                is_unique: false,
                                auto_increment: false,
                                fk_target_table: parentName,
                                fk_target_column: parentPk.name,
                                description: `Referencia a ${parentName}.${parentPk.name}`,
                                tutor_explanation: `Clave foránea hacia '${parentName}'.`,
                            },
                            {
                                name: rightFk,
                                data_type: childPk.data_type,
                                length: childPk.length,
                                nullable: false,
                                is_pk: false,
                                is_fk: true,
                                is_unique: false,
                                auto_increment: false,
                                fk_target_table: childName,
                                fk_target_column: childPk.name,
                                description: `Referencia a ${childName}.${childPk.name}`,
                                tutor_explanation: `Clave foránea hacia '${childName}'.`,
                            },
                        ],
                        indexes: [leftFk, rightFk],
                        tutor_explanation: `Tabla intermedia creada para resolver la relación Muchos-a-Muchos entre '${parentName}' y '${childName}'.`,
                    });
                }

                state.contract.relations.push({
                    id: `rel_${assocName}_${parentName}_${Date.now()}`,
                    source_table: assocName,
                    source_column: leftFk,
                    target_table: parentName,
                    target_column: parentPk.name,
                    cardinality: "N:M",
                    on_delete: onDel,
                    on_update: "CASCADE",
                    via_table: assocName,
                    tutor_explanation: `Vincula '${assocName}' con '${parentName}' en la relación N:M.`,
                });
                state.contract.relations.push({
                    id: `rel_${assocName}_${childName}_${Date.now() + 1}`,
                    source_table: assocName,
                    source_column: rightFk,
                    target_table: childName,
                    target_column: childPk.name,
                    cardinality: "N:M",
                    on_delete: onDel,
                    on_update: "CASCADE",
                    via_table: assocName,
                    tutor_explanation: `Vincula '${assocName}' con '${childName}' en la relación N:M.`,
                });
            } else {
                const fkName = `${parentName.replace(/s$/, "")}_${parentPk.name}`;
                const childTbl = state.contract.tables.find((t) => t.name === childName);
                if (childTbl && !childTbl.columns.some((c) => c.name === fkName)) {
                    childTbl.columns.splice(1, 0, {
                        name: fkName,
                        data_type: parentPk.data_type,
                        length: parentPk.length,
                        nullable: false,
                        is_pk: false,
                        is_fk: true,
                        is_unique: card === "1:1",
                        auto_increment: false,
                        fk_target_table: parentName,
                        fk_target_column: parentPk.name,
                        description: `Clave foránea hacia ${parentName}.${parentPk.name}`,
                        tutor_explanation: `Conecta cada fila de '${childName}' con '${parentName}'.`,
                    });
                }

                state.contract.relations.push({
                    id: `rel_${childName}_${parentName}_${Date.now()}`,
                    source_table: childName,
                    source_column: fkName,
                    target_table: parentName,
                    target_column: parentPk.name,
                    cardinality: card,
                    on_delete: onDel,
                    on_update: "CASCADE",
                    tutor_explanation: `Relación ${card} definida visualmente con política ON DELETE ${onDel}.`,
                });
            }

            closeModal();
            handleLocalSchemaMutation(state.contract, true);
        });
    }

    function bindShieldModal() {
        const modal = document.getElementById("disaster-shield-modal");
        const closeShield = () => modal.classList.add("hidden");

        document.getElementById("btn-shield-cancel").addEventListener("click", closeShield);

        document.getElementById("btn-shield-use-safe").addEventListener("click", () => {
            const safeSql = document.getElementById("shield-safe-sql").textContent;
            if (safeSql) {
                setSQLCodeValue(safeSql);
                refreshLiveSQLDecomposition();
            }
            closeShield();
            showToast("Alternativa segura con cláusula WHERE cargada en el editor.");
        });

        document.getElementById("btn-shield-force").addEventListener("click", async () => {
            closeShield();
            await executeSQLQuery(true);
        });
    }

    let pendingDeleteCallback = null;

    function openConfirmDeleteModal(title, message, onConfirm) {
        const modal = document.getElementById("confirm-delete-modal");
        if (!modal) return;
        document.getElementById("confirm-del-title").textContent = title;
        document.getElementById("confirm-del-message").textContent = message;
        pendingDeleteCallback = onConfirm;
        modal.classList.remove("hidden");
    }

    function requestDeleteTable(tableName) {
        if (!state.contract) return;
        const relCount = (state.contract.relations || []).filter(
            (r) => r.source_table === tableName || r.target_table === tableName
        ).length;
        const msg =
            relCount > 0
                ? `¿Deseas eliminar la tabla '${tableName}' del esquema? También se eliminarán ${relCount} relación(es) vinculadas a ella. (Si la base de datos ya está desplegada, pulsa 'Aprobar y Desplegar' después para aplicarlo en SQLite).`
                : `¿Deseas eliminar la tabla '${tableName}' del esquema actual?`;

        openConfirmDeleteModal(`Eliminar Tabla '${tableName}'`, msg, () => {
            state.contract.tables = state.contract.tables.filter((t) => t.name !== tableName);
            state.contract.relations = state.contract.relations.filter(
                (r) => r.source_table !== tableName && r.target_table !== tableName
            );
            (state.contract.tables || []).forEach((t) => {
                (t.columns || []).forEach((c) => {
                    if (c.fk_target_table === tableName) {
                        c.is_fk = false;
                        c.fk_target_table = null;
                        c.fk_target_column = null;
                    }
                });
            });
            if (state.selectedElement && state.selectedElement.table === tableName) {
                state.selectedElement = null;
            }
            if (state.explorer.activeTable === tableName) {
                state.explorer.activeTable = state.contract.tables[0] ? state.contract.tables[0].name : "";
            }
            handleLocalSchemaMutation(state.contract, true);
            showToast(`Tabla '${tableName}' eliminada del boceto. Pulsa 'Aprobar y Desplegar' para aplicarlo en disco.`);
        });
    }

    function requestDeleteProject(dbName) {
        openConfirmDeleteModal(
            `Eliminar Proyecto '${dbName}.db'`,
            `Se eliminará permanentemente el archivo '${dbName}.db', su esquema JSON y todo su historial de migraciones de la carpeta workspaces/. Esta acción no se puede deshacer.`,
            async () => {
                try {
                    const res = await apiFetch(`/api/databases/${encodeURIComponent(dbName)}`, {
                        method: "DELETE",
                    });
                    state.databases = res.databases || [];
                    showToast(`Proyecto '${dbName}.db' eliminado correctamente.`);
                    if (state.contract && state.contract.db_name === dbName) {
                        if (state.databases.length > 0) {
                            await loadDatabaseProject(state.databases[0].db_name);
                        } else {
                            createBlankProjectContract("mi_proyecto", "Mi Proyecto Relacional");
                        }
                    } else {
                        renderDatabasesSidebar();
                        syncAllViews();
                    }
                } catch (err) {
                    showToast(err.message);
                }
            }
        );
    }

    function createBlankProjectContract(rawName, rawTitle, silent = false, emptyTables = false) {
        const cleanName = (rawName || "nuevo_proyecto").trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_") || "nuevo_proyecto";
        const title = (rawTitle || cleanName.replace(/_/g, " ")).trim();
        state.activeDbName = cleanName;
        state.history = [];
        const initialTables = emptyTables
            ? []
            : [
                  {
                      name: "entidad_principal",
                      description: "Primera tabla del nuevo proyecto (renómbrala o añade más tablas)",
                      is_associative: false,
                      is_historical: false,
                      position_x: 40,
                      position_y: 40,
                      columns: [
                          {
                              name: "id",
                              data_type: "INTEGER",
                              nullable: false,
                              is_pk: true,
                              is_fk: false,
                              is_unique: false,
                              auto_increment: true,
                              description: "Identificador único subrogado",
                              tutor_explanation: "Clave primaria autoincremental.",
                          },
                          {
                              name: "nombre",
                              data_type: "VARCHAR",
                              length: 150,
                              nullable: false,
                              is_pk: false,
                              is_fk: false,
                              is_unique: false,
                              auto_increment: false,
                              description: "Nombre principal del registro",
                              tutor_explanation: "Atributo descriptivo principal.",
                          },
                      ],
                      indexes: [],
                      tutor_explanation: "Entidad inicial de tu nuevo proyecto.",
                  },
              ];
        state.contract = {
            db_name: cleanName,
            title: title,
            description: "Nuevo proyecto creado en blanco listo para modelar.",
            source_prompt: "",
            dialect: state.activeDialect,
            is_deployed: false,
            version: 1,
            updated_at: new Date().toISOString().slice(0, 19),
            tables: initialTables,
            relations: [],
            audit_alerts: [],
            tutor_metadata: {
                nlp_summary: "Espacio de trabajo en blanco. Añade una tabla, usa Texto a Esquema o abre una base de datos .db.",
            },
        };
        state.selectedElement =
            initialTables.length > 0
                ? { type: "table", table: initialTables[0].name, data: initialTables[0] }
                : null;
        const dbInput = document.getElementById("nlp-db-name-input");
        const promptInput = document.getElementById("nlp-prompt-input");
        if (dbInput) dbInput.value = cleanName;
        if (promptInput) promptInput.value = "";
        state.explorer.activeTable = initialTables.length > 0 ? initialTables[0].name : "";
        state.explorer.rows = [];
        state.explorer.totalRows = 0;
        renderUndeployedExplorerNotice();
        state.activeSqlFile = { filename: `${cleanName}.sql`, path: null };
        updateActiveSQLFilenameUI();
        setSQLCodeValue(`-- Proyecto: ${title} (${cleanName}.db)\n-- Escribe tus sentencias SQL o diseña el esquema en el Lienzo ER\n\n`);
        activateCenterView("canvas");
        undoManager.reset(state.contract);
        handleLocalSchemaMutation(state.contract, true, false);
        if (!silent) {
            showToast(`Nuevo proyecto '${title}' creado en borrador.`);
        }
    }

    function openDbSwitchModal(info) {
        const modal = document.getElementById("db-switch-modal");
        const msgEl = document.getElementById("db-switch-message");
        const stayBtn = document.getElementById("btn-db-switch-stay");
        const goBtn = document.getElementById("btn-db-switch-go");
        if (!modal || !msgEl) return;
        const existsTxt = info.target_exists
            ? "ya existe en tu carpeta (puede contener tablas previas)"
            : "aún no existe y se crearía en una carpeta nueva";
        msgEl.textContent =
            `Tu script contiene '${info.statement_type} ${info.target_db}', pero actualmente estás trabajando en el proyecto '${info.current_db}'. ` +
            `La base de datos '${info.target_db}' ${existsTxt}. ¿Dónde deseas ejecutar el script?`;
        if (stayBtn) stayBtn.textContent = `Ejecutar en '${info.current_db}' (aislado)`;
        if (goBtn) goBtn.textContent = info.target_exists ? `Abrir '${info.target_db}'` : `Crear y abrir '${info.target_db}'`;
        modal.classList.remove("hidden");
    }

    function bindProjectAndDeleteModals() {
        const newModal = document.getElementById("new-project-modal");
        const delModal = document.getElementById("confirm-delete-modal");
        const dbSwitchModal = document.getElementById("db-switch-modal");

        const openNewProj = () => {
            const existingNames = new Set((state.databases || []).map((d) => String(d.db_name || "").toLowerCase()));
            let idx = 1;
            while (existingNames.has(`proyecto_${idx}`)) idx += 1;
            document.getElementById("new-proj-name").value = `proyecto_${idx}`;
            document.getElementById("new-proj-title").value = `Proyecto Relacional ${idx}`;
            document.getElementById("new-proj-prompt").value = "";
            newModal.classList.remove("hidden");
        };

        const btnHeaderNew = document.getElementById("btn-new-project");
        const btnSidebarNew = document.getElementById("btn-sidebar-new-project");
        const btnSaveBundle = document.getElementById("btn-save-project-bundle");
        if (btnHeaderNew) btnHeaderNew.addEventListener("click", openNewProj);
        if (btnSidebarNew) btnSidebarNew.addEventListener("click", openNewProj);
        if (btnSaveBundle) btnSaveBundle.addEventListener("click", () => saveProjectBundle(false));

        if (dbSwitchModal) {
            const closeSwitch = () => dbSwitchModal.classList.add("hidden");
            document.getElementById("btn-cancel-db-switch")?.addEventListener("click", () => {
                state.pendingDbSwitchSql = null;
                closeSwitch();
            });
            document.getElementById("btn-db-switch-stay")?.addEventListener("click", async () => {
                closeSwitch();
                await executeSQLQuery(false, 1, "stay");
            });
            document.getElementById("btn-db-switch-go")?.addEventListener("click", async () => {
                closeSwitch();
                await executeSQLQuery(false, 1, "switch");
            });
        }

        const closeNew = () => newModal.classList.add("hidden");
        document.getElementById("btn-close-new-proj-modal").addEventListener("click", closeNew);
        document.getElementById("btn-cancel-new-proj-modal").addEventListener("click", closeNew);

        document.getElementById("btn-confirm-new-proj-modal").addEventListener("click", async () => {
            const nameVal = document.getElementById("new-proj-name").value.trim();
            const titleVal = document.getElementById("new-proj-title").value.trim();
            const promptVal = document.getElementById("new-proj-prompt").value.trim();
            closeNew();

            if (promptVal) {
                document.getElementById("nlp-db-name-input").value = nameVal || "nuevo_proyecto";
                document.getElementById("nlp-prompt-input").value = promptVal;
                await runNLPInference({ preserveDbName: true });
            } else {
                createBlankProjectContract(nameVal, titleVal);
            }
        });

        const closeDel = () => {
            delModal.classList.add("hidden");
            pendingDeleteCallback = null;
            const confirmBtn = document.getElementById("btn-confirm-del-modal");
            if (confirmBtn) {
                confirmBtn.textContent =
                    state.lang === "en" ? "Delete Permanently" : "Eliminar Definitivamente";
            }
            const subtitleEl = document.getElementById("confirm-del-subtitle");
            if (subtitleEl) {
                subtitleEl.textContent =
                    state.lang === "en"
                        ? "This action cannot be undone."
                        : "Esta acción no se puede deshacer.";
            }
        };
        document.getElementById("btn-cancel-del-modal").addEventListener("click", closeDel);
        document.getElementById("btn-confirm-del-modal").addEventListener("click", async () => {
            const cb = pendingDeleteCallback;
            closeDel();
            if (cb) await cb();
        });

        // Controles de Carpeta de Proyectos Conectada
        const btnChangeWs = document.getElementById("btn-change-workspace");
        const btnOpenWs = document.getElementById("btn-open-workspace-explorer");
        const btnImportDb = document.getElementById("btn-import-db");

        if (btnChangeWs) {
            btnChangeWs.addEventListener("click", async () => {
                try {
                    const res = await apiFetch("/api/workspace/select", {
                        method: "POST",
                        body: JSON.stringify({}),
                    });
                    if (res.changed) {
                        updateWorkspacePathDisplay(res.workspaces_dir);
                        state.databases = res.databases || [];
                        renderDatabasesSidebar();
                        if (state.databases.length > 0) {
                            await loadDatabaseProject(state.databases[0].db_name);
                        } else {
                            createBlankProjectContract("nuevo_proyecto", "Nuevo Proyecto en Carpeta");
                        }
                        showToast(`Carpeta conectada: ${res.workspaces_dir}`);
                    }
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        if (btnOpenWs) {
            btnOpenWs.addEventListener("click", async () => {
                try {
                    await apiFetch("/api/workspace/open-folder", { method: "POST" });
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        const webImportAnyInput = document.getElementById("web-import-any-input");
        if (webImportAnyInput) {
            webImportAnyInput.addEventListener("change", async (ev) => {
                const file = ev.target.files && ev.target.files[0];
                if (!file) return;
                try {
                    await importExternalFile(file);
                } finally {
                    webImportAnyInput.value = "";
                }
            });
        }

        if (btnImportDb) {
            btnImportDb.addEventListener("click", async () => {
                try {
                    const res = await apiFetch("/api/workspace/import-db", { method: "POST" });
                    if (res.requires_web_upload && webImportAnyInput) {
                        webImportAnyInput.click();
                        return;
                    }
                    if (res.imported && res.db_name) {
                        await applyImportedDatabaseResult(res);
                    }
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        const btnSaveDbAs = document.getElementById("btn-save-db-as");
        if (btnSaveDbAs) {
            btnSaveDbAs.addEventListener("click", async () => {
                if (!state.contract) return;
                try {
                    const res = await apiFetch("/api/files/save-db-as", {
                        method: "POST",
                        body: JSON.stringify({ db_name: state.contract.db_name }),
                    });
                    if (res.saved) {
                        showToast(`Copia de base de datos guardada en: ${res.path}`);
                    }
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        const btnSaveProject = document.getElementById("btn-save-project");
        if (btnSaveProject) {
            btnSaveProject.addEventListener("click", async () => {
                if (!state.contract) return;
                try {
                    const res = await apiFetch("/api/files/save-project", {
                        method: "POST",
                        body: JSON.stringify({
                            schema_contract: state.contract,
                            include_data: true,
                        }),
                    });
                    if (res.saved) {
                        showToast(
                            `Proyecto portable guardado en: ${res.path}${
                                res.has_embedded_db ? " (incluye datos SQLite)" : ""
                            }`
                        );
                    } else if (res.web_download && res.content) {
                        const dlName = res.filename || `${state.contract.db_name}.chemysql`;
                        triggerFileDownload(res.content, dlName, res.mime_type || "application/json;charset=utf-8");
                        showToast(`Proyecto portable descargado: ${dlName}`);
                    }
                } catch (err) {
                    showToast(err.message);
                }
            });
        }

        const applyImportedProjectResult = async (res) => {
            if (!res || !res.imported || !res.schema_contract) return;
            state.contract = res.schema_contract;
            state.activeDbName = state.contract.db_name;
            state.ddlPreviews = res.ddl_previews || state.ddlPreviews;
            state.history = res.history || [];
            state.databases = res.databases || state.databases;
            if (relDiagram) relDiagram.lastDbKey = "";
            if (res.active_sql_script && typeof res.active_sql_script === "string" && res.active_sql_script.trim()) {
                setSQLCodeValue(res.active_sql_script);
            }
            undoManager.reset(state.contract);
            syncAllViews();
            erCanvas.fitToViewport();
            if (state.contract.is_deployed && state.contract.tables.length > 0) {
                state.explorer.activeTable = state.contract.tables[0].name;
                await loadExplorerTableRows();
            } else {
                renderUndeployedExplorerNotice();
            }
            showToast(
                `Proyecto '${state.contract.title || state.contract.db_name}' restaurado con su maquetación e historial.`
            );
        };

        const webProjectInput = document.getElementById("web-project-file-input");
        if (webProjectInput) {
            webProjectInput.addEventListener("change", async (ev) => {
                const file = ev.target.files && ev.target.files[0];
                if (!file) return;
                try {
                    const text = await file.text();
                    const res = await apiFetch("/api/files/open-project", {
                        method: "POST",
                        body: JSON.stringify({ bundle_content: text }),
                    });
                    await applyImportedProjectResult(res);
                } catch (err) {
                    showToast(err.message);
                } finally {
                    webProjectInput.value = "";
                }
            });
        }

        const btnOpenProject = document.getElementById("btn-open-project");
        if (btnOpenProject) {
            btnOpenProject.addEventListener("click", async () => {
                try {
                    const res = await apiFetch("/api/files/open-project", {
                        method: "POST",
                        body: JSON.stringify({}),
                    });
                    if (res.requires_web_upload && webProjectInput) {
                        webProjectInput.click();
                        return;
                    }
                    await applyImportedProjectResult(res);
                } catch (err) {
                    showToast(err.message);
                }
            });
        }
    }

    async function applyImportedDatabaseResult(res) {
        if (!res || !res.imported || !res.db_name) return;
        state.databases = res.databases || state.databases;
        if (res.schema_contract) {
            state.activeDbName = res.db_name;
            state.contract = res.schema_contract;
            state.ddlPreviews = res.ddl_previews || state.ddlPreviews;
            state.history = res.history || [];
            state.selectedElement =
                state.contract.tables && state.contract.tables[0]
                    ? { type: "table", table: state.contract.tables[0].name, data: state.contract.tables[0] }
                    : null;
            if (relDiagram) relDiagram.lastDbKey = "";
            undoManager.reset(state.contract);
            syncAllViews();
            erCanvas.fitToViewport();
            if (state.contract.is_deployed && state.contract.tables && state.contract.tables.length > 0) {
                state.explorer.activeTable = state.contract.tables[0].name;
                state.explorer.page = 1;
                await loadExplorerTableRows();
            } else {
                renderUndeployedExplorerNotice();
            }
        } else {
            await loadDatabaseProject(res.db_name);
        }

        const scriptToLoad = res.starter_sql || res.active_sql_script || "";
        if (scriptToLoad && typeof scriptToLoad === "string" && scriptToLoad.trim()) {
            state.activeSqlFile = { filename: `${res.db_name}_consultas.sql`, path: null };
            updateActiveSQLFilenameUI();
            setSQLCodeValue(scriptToLoad);
            await refreshLiveSQLDecomposition();
        }

        // Si se detectó un dialecto estándar, sincronizar el selector de dialecto DDL
        if (res.detected_dialect && ["sqlite", "mysql", "postgresql", "sqlserver"].includes(res.detected_dialect)) {
            state.activeDialect = res.detected_dialect;
            const ddlSel = document.getElementById("ddl-dialect-select");
            if (ddlSel) ddlSel.value = res.detected_dialect;
            renderDDLPreview();
        }

        // Mostrar inmediatamente el esquema importado en el Lienzo ER (con Explorador y Editor SQL ya listos)
        activateCenterView("canvas");
        erCanvas.fitToViewport();

        // Si hubo avisos durante la importación SQL, mostrarlos en el log de resultados SQL para diagnóstico
        if (Array.isArray(res.warnings) && res.warnings.length > 0) {
            const metaEl = document.getElementById("sql-results-meta");
            if (metaEl) {
                metaEl.textContent = `Importación con ${res.warnings.length} aviso(s): ${res.warnings.slice(0, 3).join(" | ")}`;
            }
        }

        const tCount = res.table_count ?? (state.contract?.tables?.length || 0);
        const rCount = typeof res.total_rows === "number" ? ` · ${res.total_rows} filas` : "";
        const dialectTag = res.detected_dialect ? ` (${String(res.detected_dialect).toUpperCase()})` : "";
        const warnCount = Array.isArray(res.warnings) && res.warnings.length > 0 ? ` (${res.warnings.length} aviso(s))` : "";
        showToast(`BD '${res.db_name}'${dialectTag} importada: ${tCount} tabla(s)${rCount}${warnCount}.`);
    }

    function arrayBufferToBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        let binary = "";
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }

    async function importExternalFile(file) {
        if (!file) return;
        const name = file.name || "importado.sql";
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "";
        const sqliteHeader = "SQLite format 3\u0000";
        const sqlExtensions = new Set([
            ".sql", ".mysql", ".mariadb", ".pgsql", ".psql", ".postgres",
            ".tsql", ".mssql", ".sqlserver", ".ora", ".oracle", ".plsql",
            ".ddl", ".dml", ".dump", ".txt",
        ]);
        const sqliteExtensions = new Set([".db", ".sqlite", ".sqlite3", ".db3", ".s3db", ".sl3"]);

        try {
            // 1. Detección automática por cabecera binaria (SQLite, GZIP .sql.gz o ZIP .zip)
            const headBuf = await file.slice(0, 16).arrayBuffer();
            const headBytes = new Uint8Array(headBuf);
            const headStr = String.fromCharCode.apply(null, headBytes);
            const isSqliteMagic = headStr === sqliteHeader;
            const isGzipMagic = headBytes.length >= 2 && headBytes[0] === 0x1f && headBytes[1] === 0x8b;
            const isZipMagic = headBytes.length >= 4 && headBytes[0] === 0x50 && headBytes[1] === 0x4b && headBytes[2] === 0x03 && headBytes[3] === 0x04;

            if (isSqliteMagic || isGzipMagic || isZipMagic || sqliteExtensions.has(ext) || ext === ".gz" || ext === ".zip") {
                showToast(`Importando archivo '${name}'...`);
                const buf = await file.arrayBuffer();
                const b64 = arrayBufferToBase64(buf);
                const res = await apiFetch("/api/workspace/import-binary-db", {
                    method: "POST",
                    body: JSON.stringify({ filename: name, content_base64: b64 }),
                });
                await applyImportedDatabaseResult(res);
                return;
            }

            // 2. Proyecto portable ChemySQL (.chemysql / .json)
            if (ext === ".chemysql" || ext === ".json") {
                const text = await file.text();
                const res = await apiFetch("/api/files/open-project", {
                    method: "POST",
                    body: JSON.stringify({ bundle_content: text }),
                });
                res.source_kind = "chemysql";
                await applyImportedDatabaseResult(res);
                return;
            }

            // 3. Cualquier archivo de texto o volcado SQL (.sql, .mysql, .pgsql, .tsql, .ora, .ddl, .dump, etc.)
            const looksBinary = headBytes.some((b) => b === 0);
            if (sqlExtensions.has(ext) || !looksBinary) {
                showToast(`Importando volcado SQL '${name}'...`);
                const text = await file.text();
                const trimmed = text.trim();
                if (trimmed.startsWith("{")) {
                    try {
                        const parsed = JSON.parse(trimmed);
                        if (parsed && typeof parsed === "object" && (parsed.schema_contract || parsed.tables)) {
                            const res = await apiFetch("/api/files/open-project", {
                                method: "POST",
                                body: JSON.stringify({ bundle_content: text }),
                            });
                            res.source_kind = "chemysql";
                            await applyImportedDatabaseResult(res);
                            return;
                        }
                    } catch (_ignored) {
                        // Continuar como volcado SQL
                    }
                }
                const res = await apiFetch("/api/workspace/import-sql", {
                    method: "POST",
                    body: JSON.stringify({ sql_content: text, filename: name }),
                });
                await applyImportedDatabaseResult(res);
                return;
            }

            showToast(`El archivo binario '${name}' no es una base de datos SQLite ni un volcado SQL válido.`);
        } catch (err) {
            showToast(err.message || `Error al importar '${name}'.`);
        }
    }

    function bindGlobalDragAndDrop() {
        const overlay = document.getElementById("global-drop-overlay");
        if (!overlay) return;
        let dragDepth = 0;

        const hasFiles = (e) => {
            const types = e.dataTransfer && e.dataTransfer.types;
            if (!types) return false;
            return Array.from(types).includes("Files");
        };

        window.addEventListener("dragenter", (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragDepth += 1;
            overlay.classList.remove("hidden");
        });

        window.addEventListener("dragover", (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        });

        window.addEventListener("dragleave", (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) {
                overlay.classList.add("hidden");
            }
        });

        window.addEventListener("drop", async (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragDepth = 0;
            overlay.classList.add("hidden");
            const files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length > 0) {
                await importExternalFile(files[0]);
            }
        });
    }

    function bindResizablePanels() {
        const leftResizer = document.getElementById("resizer-left");
        const rightResizer = document.getElementById("resizer-right");
        const sqlResultsResizer = document.getElementById("resizer-sql-results");
        const sqlResultsSection = document.getElementById("sql-results-section");
        const sqlSubpaneDml = document.getElementById("sql-subpane-dml");
        let activeResizer = null;

        leftResizer.addEventListener("mousedown", () => {
            activeResizer = "left";
            leftResizer.classList.add("resizing");
        });

        rightResizer.addEventListener("mousedown", () => {
            activeResizer = "right";
            rightResizer.classList.add("resizing");
        });

        if (sqlResultsResizer && sqlResultsSection && sqlSubpaneDml) {
            sqlResultsResizer.addEventListener("mousedown", (e) => {
                e.preventDefault();
                activeResizer = "sql-results";
                sqlResultsResizer.classList.add("resizing");
            });
        }

        window.addEventListener("mousemove", (e) => {
            if (!activeResizer) return;
            if (activeResizer === "left") {
                const w = Math.max(210, Math.min(440, e.clientX));
                document.documentElement.style.setProperty("--sidebar-left-width", `${w}px`);
                writeStorage(STORAGE_KEYS.leftWidth, w);
            } else if (activeResizer === "right") {
                const w = Math.max(290, Math.min(560, window.innerWidth - e.clientX));
                document.documentElement.style.setProperty("--sidebar-right-width", `${w}px`);
                writeStorage(STORAGE_KEYS.rightWidth, w);
            } else if (activeResizer === "sql-results" && sqlResultsSection && sqlSubpaneDml) {
                const rect = sqlSubpaneDml.getBoundingClientRect();
                const maxH = Math.max(180, Math.round(rect.height * 0.65));
                const nextH = Math.max(100, Math.min(maxH, Math.round(rect.bottom - e.clientY)));
                sqlResultsSection.style.height = `${nextH}px`;
            }
        });

        window.addEventListener("mouseup", () => {
            if (!activeResizer) return;
            leftResizer.classList.remove("resizing");
            rightResizer.classList.remove("resizing");
            if (sqlResultsResizer) sqlResultsResizer.classList.remove("resizing");
            activeResizer = null;
        });
    }

    document.addEventListener("DOMContentLoaded", initApp);
