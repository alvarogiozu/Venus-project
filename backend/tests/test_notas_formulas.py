from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import app
from app.routers import notas_formulas


def test_formula_catalog_returns_empty_when_table_is_not_installed(monkeypatch):
    class MissingTable:
        def table(self, _name):
            raise RuntimeError("table missing")

    monkeypatch.setattr(notas_formulas, "get_supabase", lambda: MissingTable())
    with TestClient(app) as client:
        response = client.get("/api/notas/formulas")
    assert response.status_code == 200
    assert response.json() == []


def test_course_formula_endpoint_filters_canonical_code(monkeypatch):
    data = [
        {"curso_id": 5, "codigo_curso": "BMA01", "ciclo": "2026-I", "version": "1", "formula_json": {"componentes": [], "sustitutorio": {"habilitado": False, "reemplazaCodigos": [], "soloSiMejora": True}, "notaMinimaAprobatoria": 10.5, "reglaRedondeoFinal": "nearest", "escalaMax": 20}, "verificado": True},
        {"curso_id": 14, "codigo_curso": "BFI01", "ciclo": "2026-I", "version": "1", "formula_json": {"componentes": [], "sustitutorio": {"habilitado": False, "reemplazaCodigos": [], "soloSiMejora": True}, "notaMinimaAprobatoria": 10.5, "reglaRedondeoFinal": "nearest", "escalaMax": 20}, "verificado": True},
    ]

    class Query:
        def select(self, _columns): return self
        def eq(self, _column, _value): return self
        def execute(self): return SimpleNamespace(data=data)

    class ClientStub:
        def table(self, _name): return Query()

    monkeypatch.setattr(notas_formulas, "get_supabase", lambda: ClientStub())
    with TestClient(app) as client:
        response = client.get("/api/notas/formulas/bfi01")
    assert response.status_code == 200
    assert [item["codigoCurso"] for item in response.json()] == ["BFI01"]
