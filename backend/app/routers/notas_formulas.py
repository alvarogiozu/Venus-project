import logging

from fastapi import APIRouter

from app.core.database import get_supabase

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/notas/formulas", tags=["notas-formulas"])


def _catalog() -> list[dict]:
    """Read only public formula catalog; unavailable schema safely means no formulas."""
    try:
        response = get_supabase().table("curso_formulas_evaluacion").select(
            "curso_id,codigo_curso,ciclo,version,formula_json,fuente_silabo,verificado,created_at,updated_at"
        ).eq("verificado", True).execute()
        items = []
        for row in response.data or []:
            formula = row.get("formula_json")
            if not isinstance(formula, dict):
                continue
            items.append({
                **formula,
                "cursoId": row.get("curso_id"),
                "codigoCurso": row.get("codigo_curso"),
                "version": row.get("version"),
                "origen": "oficial",
                "fuenteSilabo": row.get("fuente_silabo"),
                "verificado": row.get("verificado") is True,
            })
        return items
    except Exception as error:  # table is provisioned only after manual migration review
        logger.info("Catálogo público de fórmulas no disponible (%s).", type(error).__name__)
        return []


@router.get("")
def list_formulas() -> list[dict]:
    return _catalog()


@router.get("/{codigo_curso}")
def get_course_formulas(codigo_curso: str) -> list[dict]:
    code = "".join(codigo_curso.upper().split())
    return [item for item in _catalog() if str(item.get("codigoCurso", "")).upper() == code]
