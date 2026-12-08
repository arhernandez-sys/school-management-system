"""Attendance router (api-spec §5 Module 8, FR-ATT-*, D-Q4).

Thin transport; the service owns DB + transactions. Mounts under `/api/v1`.

Endpoints:
  GET /attendance/offerings  T/P/S     -> AttendanceOfferingsResponse
  GET /attendance            T/P/S     -> AttendanceRegister    (offering_id REQUIRED)
  PUT /attendance            Teacher   -> AttendanceUpsertResponse
  GET /attendance/summary    T/P/S     -> AttendanceSummaryResponse
  GET /attendance/alerts     T/P/S     -> AttendanceAlertsResponse   (D44)
  GET /attendance/me         Student   -> MyAttendanceResponse
  GET /attendance/students/{id}  Dean  -> MyAttendanceResponse

Paths follow the finished frontend (`?offering_id=`), NOT api-spec §8's original
`/attendance/class/{class_id}` shape — see the api-spec reconciliation note.

Route order: the literal `/offerings`, `/summary` and `/me` are declared before the
bare `/attendance` handlers, though no path param makes them ambiguous.

Recording is teacher-only: P/S read the register and the summary but do not mark it.
"""

from __future__ import annotations

import uuid
from datetime import date, time
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.common.enums import Role
from app.common.schemas import ErrorResponse
from app.core.deps import get_db, require_role, require_role_within_access_window
from app.modules.attendance import service
from app.modules.attendance.schemas import (
    AttendanceAlertsResponse,
    AttendanceRegister,
    AttendanceOfferingsResponse,
    AttendanceSummaryResponse,
    AttendanceUpsertRequest,
    AttendanceUpsertResponse,
    MyAttendanceResponse,
)
from app.modules.users.models import User

router = APIRouter(prefix="/attendance", tags=["attendance"])

_ERR = {"model": ErrorResponse}
_staff = require_role(
    Role.TEACHER, Role.PRINCIPAL, Role.SECRETARY, Role.HOD, Role.AUDITOR
)
#: D43 — the HOD is a lecturer and records attendance for the offerings they teach.
#: OWNERSHIP, not this tuple, is what stops them touching a colleague's register.
_teacher = require_role(Role.TEACHER, Role.HOD)
# D39 (Meeting #2 item 6) — a graduated student past the school's post-graduation window
# loses access to their attendance record along with their grades.
_student = require_role_within_access_window(Role.STUDENT)
#: Per-student attendance across every course — the Dean's student profile tab.
_dean = require_role(Role.PRINCIPAL)


@router.get(
    "/offerings",
    response_model=AttendanceOfferingsResponse,
    summary="Offerings the caller may view or mark",
    responses={401: _ERR, 403: _ERR, 422: _ERR},
)
def list_offerings(
    academic_year_id: Annotated[uuid.UUID | None, Query()] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_staff),
) -> AttendanceOfferingsResponse:
    """Teacher → the offerings they are assigned to; P/S → all offerings of the
    year. `can_record` is true only for a teacher."""
    return service.list_offerings(db, actor=actor, academic_year_id=academic_year_id)


@router.get(
    "/alerts",
    response_model=AttendanceAlertsResponse,
    summary="Classes and students below the attendance floor (D44)",
    responses={401: _ERR, 403: _ERR, 422: _ERR},
)
def get_alerts(
    academic_year_id: Annotated[uuid.UUID | None, Query()] = None,
    threshold: Annotated[float | None, Query(ge=0, le=100)] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_staff),
) -> AttendanceAlertsResponse:
    """Defaults to the year currently active and the college's configured floor.

    D45 §23 — the floor is `school_profile.attendance_alert_threshold`, resolved in the
    service. It cannot be defaulted here: a signature default is bound at import time and
    would pin the value the process started with.

    Scoped exactly as `/offerings` is — a lecturer is alerted about their own classes and
    no one else's — because it is built on the same call. `threshold` is a query parameter
    rather than a constant so the Dean can ask "who is under 90?" without a deploy; the
    default is the rule.
    """
    return service.get_alerts(
        db, actor=actor, academic_year_id=academic_year_id, threshold=threshold
    )


@router.get(
    "/summary",
    response_model=AttendanceSummaryResponse,
    summary="Attendance rates for an offering (overall, per day, per student)",
    responses={401: _ERR, 403: _ERR, 404: _ERR, 422: _ERR},
)
def get_summary(
    offering_id: Annotated[uuid.UUID, Query()],
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_staff),
) -> AttendanceSummaryResponse:
    """`by_student` spans the full active roster, so a student with no records
    still appears as a zero row."""
    return service.get_summary(
        db, actor=actor, offering_id=offering_id, date_from=date_from, date_to=date_to
    )


@router.get(
    "/me",
    response_model=MyAttendanceResponse,
    summary="The signed-in student's own attendance history",
    responses={401: _ERR, 403: _ERR, 404: _ERR, 422: _ERR},
)
def get_my_attendance(
    academic_year_id: Annotated[uuid.UUID | None, Query()] = None,
    semester_id: Annotated[uuid.UUID | None, Query()] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_student),
) -> MyAttendanceResponse:
    """Student-only, self-scoped. History is newest-first.

    `semester_id` narrows within the selected year; omitted, the history spans the
    whole year exactly as before."""
    return service.get_my_attendance(
        db, actor=actor, academic_year_id=academic_year_id, semester_id=semester_id
    )


@router.get(
    "/students/{student_id}",
    response_model=MyAttendanceResponse,
    summary="One student's attendance across all their courses (Dean)",
    responses={401: _ERR, 403: _ERR, 404: _ERR, 422: _ERR},
)
def get_student_attendance(
    student_id: uuid.UUID,
    academic_year_id: Annotated[uuid.UUID | None, Query()] = None,
    semester_id: Annotated[uuid.UUID | None, Query()] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_dean),
) -> MyAttendanceResponse:
    """The Attendance tab on the Dean's student profile. Same payload as `/me`, computed
    by the same code, for a student chosen by id instead of the caller's own record."""
    return service.get_student_attendance(
        db,
        actor=actor,
        student_id=student_id,
        academic_year_id=academic_year_id,
        semester_id=semester_id,
    )


@router.get(
    "",
    response_model=AttendanceRegister,
    summary="The register for one scheduled session (offering, date, start_time)",
    responses={401: _ERR, 403: _ERR, 404: _ERR, 422: _ERR},
)
def get_register(
    offering_id: Annotated[uuid.UUID, Query()],
    on_date: Annotated[date | None, Query(alias="date")] = None,
    start_time: Annotated[time | None, Query()] = None,
    db: Session = Depends(get_db),
    actor: User = Depends(_staff),
) -> AttendanceRegister:
    """`offering_id` is required — omitting it is a 422. `date` defaults to today.
    `start_time` picks one of the day's scheduled sessions (default: the first).
    An unmarked student has `status: null`, which is not an attendance value."""
    return service.get_register(
        db, actor=actor, offering_id=offering_id, on_date=on_date, start_time=start_time
    )


@router.put(
    "",
    response_model=AttendanceUpsertResponse,
    summary="Mark the register for one scheduled session (teacher)",
    responses={401: _ERR, 403: _ERR, 404: _ERR, 409: _ERR, 422: _ERR},
)
def upsert_register(
    payload: AttendanceUpsertRequest,
    db: Session = Depends(get_db),
    actor: User = Depends(_teacher),
) -> AttendanceUpsertResponse:
    """Teacher-only (403 for P/S) + offering ownership (404). Rejects future dates
    (422 future_date_not_allowed), archived years (409) and non-roster students
    (422 student_not_enrolled) and sessions not on the offering's schedule
    (422 no_scheduled_session). Upsert key is (offering, student, date, start_time)."""
    return service.upsert_register(db, actor=actor, payload=payload)
