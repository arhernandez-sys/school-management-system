import { http, HttpResponse } from 'msw';
import { API_BASE_URL } from '@shared/api/client';
import {
  DEMO_DATASET,
  DEMO_TODAY_ISO,
  getCourse,
  getSemester,
  getTeacher,
  listTeachers,
  demoHodTeacherIds,
  offeringLabel,
  offeringsForYear,
  offeringsOwnedByTeacher,
  rosterFor,
} from '@shared/api/mocks/demo/dataset';
import type { DemoOffering, DemoTeacher, DemoUser } from '@shared/api/mocks/demo/dataset';
import { errorResponse, listParamsFrom } from './_helpers';

/**
 * MSW handlers for the TEACHERS module (api-spec §5 Module 4) — DEMO.
 *
 * Backs the Teachers directory + detail + admin CRUD entirely against the shared
 * in-memory dataset (no backend). Response shapes mirror api-spec §5.4:
 *  - GET    /teachers            → Page[TeacherListItem]  (search + status + specialization)
 *  - GET    /teachers/{id}       → TeacherDetail          (profile + classes_taught + audit;
 *                                  `?academic_year_id=` scopes classes_taught — D42 §2)
 *  - GET    /teachers/{id}/years → {items: TeacherYear[]}  (years this lecturer taught in)
 *  - POST   /teachers            → TeacherDetail (201); optional create_login returns the
 *                                  one-time temporary_password on the wrapper envelope.
 *  - PATCH  /teachers/{id}       → TeacherDetail          (benign profile edits)
 *  - POST   /teachers/{id}/status→ TeacherDetail          (activate/deactivate; 409 if the
 *                                  teacher still has active assignments)
 *  - DELETE /teachers/{id}       → 204                    (409 if assigned; FK RESTRICT)
 *
 * Wire format is snake_case; the demo mutates DEMO_DATASET in-session so creates/edits
 * persist across screens until reload. Do NOT touch handlers/index.ts.
 */
const D = DEMO_DATASET;

/**
 * The seeded teacher a demo teacher login stands in for. The mock login (fixtures.ts)
 * carries the placeholder `teacher_profile_id = "mock-teacher-profile"`, which is not a
 * seeded id — so the teacher "My Profile" (/me → GET /teachers/mock-teacher-profile) would
 * 404. Map that placeholder onto a real seeded teacher (teach-1, Maria Reyes), the same
 * stand-in handlers/assessments.ts uses. Real ids pass through unchanged.
 */
const DEMO_STANDIN_TEACHER_ID = 'teach-1';
function resolveTeacher(rawId: string): DemoTeacher | undefined {
  const t = getTeacher(rawId);
  if (t) return t;
  return rawId === 'mock-teacher-profile' ? getTeacher(DEMO_STANDIN_TEACHER_ID) : undefined;
}

// ── Response shapers (map internal rows → api-spec shapes) ─────────────────────

function toListItem(t: DemoTeacher) {
  return {
    id: t.id,
    staff_number: t.staff_number,
    full_name: t.full_name,
    email: t.email,
    status: t.status,
    subject_specializations: t.subject_specializations,
    /** Convenience count for the directory table (#assignments). */
    assignment_count: offeringsOwnedByTeacher(t.id).length,
    // Demo lecturers carry no date of birth, so the directory shows "—" in demo mode.
    age: null,
  };
}

/**
 * An offering the lecturer is assigned to.
 *
 * **D31** — three fields collapsed into the shared `OfferingRef`. It used to carry
 * `class_ref` (id + name + `grade_level`) beside a separate `subject` ref, because a
 * homeroom and the subject taught in it were two rows; they are one row now, so a second
 * ref could only ever restate the first. `is_active` went with `class_subjects.is_active` —
 * an offering's `is_archived` is the equivalent, and it is already on the ref's parent.
 */
function toClassTaught(offering: DemoOffering, teacherId: string) {
  const course = getCourse(offering.course_id);
  const semester = getSemester(offering.semester_id);
  return {
    offering_id: offering.id,
    offering: {
      id: offering.id,
      course: course
        ? { id: course.id, name: course.name, code: course.code, credits: course.credits }
        : { id: offering.course_id, name: 'Unknown course', code: null, credits: null },
      semester: semester
        ? {
            id: semester.id,
            name: semester.name,
            sequence: semester.sequence,
            is_active: semester.is_active,
          }
        : null,
      section_code: offering.section_code,
      label: offeringLabel(offering),
    },
    is_lead: offering.lead_teacher_id === teacherId,
  };
}

/**
 * The offerings this lecturer teaches, optionally narrowed to ONE academic year (D42 §2).
 *
 * Reaches the year through the offering's semester, like `offeringsForYear` does — an
 * offering carries no year of its own since D31.
 */
function offeringsTaught(teacherId: string, yearId?: string | null): DemoOffering[] {
  const owned = offeringsOwnedByTeacher(teacherId);
  if (!yearId) return owned;
  const inYear = new Set(offeringsForYear(yearId).map((o) => o.id));
  return owned.filter((o) => inYear.has(o.id));
}

/**
 * The academic years this lecturer actually has an assignment in, newest first.
 *
 * Only the years they taught, never the school's whole calendar: a switcher position with
 * nothing behind it reads as a broken screen rather than as a scoping rule. Mirrors
 * `teachers/service.teacher_years`.
 */
function yearsTaughtBy(teacherId: string) {
  const semesterIds = new Set(offeringsOwnedByTeacher(teacherId).map((o) => o.semester_id));
  const yearIds = new Set(
    D.semesters.filter((sem) => semesterIds.has(sem.id)).map((sem) => sem.academic_year_id),
  );
  return D.academic_years
    .filter((y) => yearIds.has(y.id))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Distinct students across every offering this lecturer teaches. */
function studentCountForTeacher(teacherId: string): number {
  const ids = new Set<string>();
  for (const offering of offeringsOwnedByTeacher(teacherId)) {
    for (const student of rosterFor(offering.id)) ids.add(student.id);
  }
  return ids.size;
}

function toDetail(t: DemoTeacher, yearId?: string | null) {
  const owned = offeringsTaught(t.id, yearId);
  return {
    id: t.id,
    user_id: t.user_id,
    staff_number: t.staff_number,
    full_name: t.full_name,
    email: t.email,
    phone: t.phone,
    status: t.status,
    subject_specializations: t.subject_specializations,
    has_login: t.user_id !== null,
    classes_taught: owned.map((off) => toClassTaught(off, t.id)),
    // D39 `015` — null until the lecturer is actually edited, mirroring the server.
    audit: { created_at: DEMO_TODAY_ISO, updated_at: t.updated_at ?? null },
    // Extended profile (optional; may be undefined for freshly created teachers).
    avatar_url: t.avatar_url,
    bio: t.bio,
    gender: t.gender,
    academic_qualification: t.academic_qualification,
    designation: t.designation,
    address: t.address,
    expertise: t.expertise,
    // Employment record (D39, Meeting #2 item 10). `is_employed` is DERIVED from status
    // here exactly as `service._sync_is_employed` derives it — the mock must not offer a
    // way for the two to disagree that the real API does not have.
    first_name: t.first_name,
    last_name: t.last_name,
    ssno: t.ssno,
    licensenum: t.licensenum,
    is_employed: t.status === 'active',
    hire_date: t.hire_date ?? null,
    end_date: t.end_date ?? null,
    comments: t.comments,
    student_count: studentCountForTeacher(t.id),
  };
}

/** Live offerings this lecturer teaches — blocks deactivate/delete. */
function activeAssignmentsOf(teacherId: string): DemoOffering[] {
  return offeringsOwnedByTeacher(teacherId).filter((o) => !o.is_archived);
}

function assignmentRefs(assignments: DemoOffering[]) {
  return assignments.map((offering) => ({
    offering_id: offering.id,
    // One derived label, where this used to print `class_name` · `subject_name` — two
    // fields describing one thing.
    label: offeringLabel(offering),
    course_name: getCourse(offering.course_id)?.name ?? null,
  }));
}

let teacherSeq = 100;

// ── Handlers ────────────────────────────────────────────────────────────────────

export const teachersHandlers = [
  // GET /teachers — searchable directory (Page[TeacherListItem]). Teacher = RO; Student → 403.
  http.get(`${API_BASE_URL}/teachers`, ({ request, cookies }) => {
    const url = new URL(request.url);
    // D43 — the directory was unscoped for every role that could reach it, which was
    // right while those were Dean / Registrar / Lecturer. An HOD is the first caller
    // who must see a SUBSET, so the handler now reads the session like the others do.
    const role = cookies['sis_mock_session'] ?? 'principal';
    const page = listTeachers({
      ...listParamsFrom(url),
      status: url.searchParams.get('status'),
      specialization: url.searchParams.get('specialization'),
      // Per-module year switcher: restrict to teachers assigned in the chosen year.
      academic_year_id: url.searchParams.get('academic_year_id'),
      teacher_ids: role === 'hod' ? demoHodTeacherIds(role) : null,
    });
    return HttpResponse.json({ ...page, items: page.items.map(toListItem) });
  }),

  // GET /teachers/{id}/years — the academic years this lecturer taught in (D42 §2).
  // Declared BEFORE the bare `/teachers/:teacherId` for the same reason the router
  // declares it first: a reader scanning this list should see the specific path win.
  http.get(`${API_BASE_URL}/teachers/:teacherId/years`, ({ params }) => {
    const teacher = resolveTeacher(String(params.teacherId));
    if (!teacher) return errorResponse(404, 'not_found', 'Lecturer not found.');
    return HttpResponse.json({
      items: yearsTaughtBy(teacher.id).map((y) => ({
        id: y.id,
        name: y.name,
        status: y.status,
      })),
    });
  }),

  // GET /teachers/{id} — TeacherDetail (profile + classes_taught + audit).
  // `?academic_year_id=` scopes `classes_taught` to that year (D42 §2).
  http.get(`${API_BASE_URL}/teachers/:teacherId`, ({ params, request }) => {
    const teacher = resolveTeacher(String(params.teacherId));
    if (!teacher) return errorResponse(404, 'not_found', 'Lecturer not found.');
    const yearId = new URL(request.url).searchParams.get('academic_year_id');
    return HttpResponse.json(toDetail(teacher, yearId));
  }),

  // POST /teachers — create profile; optional create_login provisions a linked account
  // and returns a one-time temporary_password on the wrapper envelope.
  http.post(`${API_BASE_URL}/teachers`, async ({ request }) => {
    const body = (await request.json()) as {
      staff_number: string;
      full_name: string;
      email?: string | null;
      phone?: string | null;
      status?: DemoTeacher['status'];
      subject_specializations?: string[] | null;
      create_login?: { email: string; role: 'teacher' } | null;
      // D40 — the full profile, so the one-screen lecturer form can send everything it
      // shows. Until now create took six fields and the rest were edit-only, which meant
      // the Dean typed a hire date into a form that silently dropped it.
      first_name?: string | null;
      last_name?: string | null;
      gender?: DemoTeacher['gender'] | null;
      bio?: string | null;
      academic_qualification?: string | null;
      designation?: string | null;
      address?: string | null;
      ssno?: string | null;
      licensenum?: string | null;
      hire_date?: string | null;
      end_date?: string | null;
      comments?: string | null;
      expertise?: { area: string; level: number }[] | null;
    };

    const staffNumber = (body.staff_number ?? '').trim();
    const fullName = (body.full_name ?? '').trim();
    if (!staffNumber || !fullName) {
      return errorResponse(422, 'validation_error', 'Staff number and full name are required.', {
        ...(staffNumber ? {} : { staff_number: ['Required.'] }),
        ...(fullName ? {} : { full_name: ['Required.'] }),
      });
    }
    if (D.teachers.some((t) => t.staff_number.toLowerCase() === staffNumber.toLowerCase())) {
      return errorResponse(409, 'duplicate_staff_number', 'A lecturer with this staff number already exists.');
    }
    const email = (body.email ?? '').trim();
    if (email && D.teachers.some((t) => t.email.toLowerCase() === email.toLowerCase())) {
      return errorResponse(409, 'duplicate_email', 'A lecturer with this email already exists.');
    }
    // Mirrors `LICENSE_PATTERN` in teachers/schemas.py, exactly as the PATCH arm below
    // does. A form that passes here and 422s against the real API is worse than no mock.
    const licence = (body.licensenum ?? '').trim();
    if (licence && !/^[A-Za-z0-9-]{1,15}$/.test(licence)) {
      return errorResponse(422, 'validation_error', 'Some fields need attention.', {
        licensenum: ['Letters, digits and hyphens only.'],
      });
    }

    teacherSeq += 1;
    const id = `teacher-new-${teacherSeq}`;

    // Optional linked login account (admin-provisioned, D5). Emits a one-time temp password.
    let userId: string | null = null;
    let temporaryPassword: string | null = null;
    if (body.create_login) {
      const loginEmail = body.create_login.email.trim();
      if (D.users.some((u) => u.email.toLowerCase() === loginEmail.toLowerCase())) {
        return errorResponse(409, 'duplicate_email', 'An account with this email already exists.');
      }
      teacherSeq += 1;
      userId = `user-new-${teacherSeq}`;
      temporaryPassword = `Temp-${staffNumber.replace(/\s+/g, '')}-${teacherSeq}`;
      const user: DemoUser = {
        id: userId,
        email: loginEmail,
        username: null,
        full_name: fullName,
        role: 'teacher',
        is_active: true,
        must_change_password: true,
        last_login_at: null,
        locale: 'en',
        theme: 'light',
        date_format: null,
        default_page_size: 25,
      };
      D.users.push(user);
    }

    const created: DemoTeacher = {
      id,
      user_id: userId,
      staff_number: staffNumber,
      full_name: fullName,
      email,
      phone: (body.phone ?? '').trim(),
      subject_specializations: body.subject_specializations ?? [],
      status: body.status ?? 'active',
      // D40 — every optional profile field, stored the way the PATCH arm stores them:
      // blank becomes `undefined`, so an untouched field reads as absent rather than as
      // an empty string the profile card would render as a mysteriously blank line.
      first_name: (body.first_name ?? '').trim() || undefined,
      last_name: (body.last_name ?? '').trim() || undefined,
      gender: body.gender ?? undefined,
      bio: (body.bio ?? '').trim() || undefined,
      academic_qualification: (body.academic_qualification ?? '').trim() || undefined,
      designation: (body.designation ?? '').trim() || undefined,
      address: (body.address ?? '').trim() || undefined,
      ssno: (body.ssno ?? '').trim() || undefined,
      licensenum: licence || undefined,
      hire_date: body.hire_date || undefined,
      end_date: body.end_date || undefined,
      comments: (body.comments ?? '').trim() || undefined,
      expertise: (body.expertise ?? [])
        .map((e) => ({
          area: e.area.trim(),
          level: Math.max(0, Math.min(100, Math.round(e.level))),
        }))
        .filter((e) => e.area.length > 0),
    };
    D.teachers.push(created);

    return HttpResponse.json(
      { teacher: toDetail(created), temporary_password: temporaryPassword },
      { status: 201 },
    );
  }),

  // PATCH /teachers/{id} — benign profile edits (NOT status; NOT role).
  http.patch(`${API_BASE_URL}/teachers/:teacherId`, async ({ params, request }) => {
    const teacher = resolveTeacher(String(params.teacherId));
    if (!teacher) return errorResponse(404, 'not_found', 'Lecturer not found.');
    const body = (await request.json()) as {
      full_name?: string;
      email?: string | null;
      phone?: string | null;
      subject_specializations?: string[] | null;
      bio?: string | null;
      gender?: DemoTeacher['gender'] | null;
      academic_qualification?: string | null;
      designation?: string | null;
      address?: string | null;
      expertise?: { area: string; level: number }[] | null;
      // D39. `is_employed` is deliberately absent, matching `TeacherUpdateRequest`.
      first_name?: string | null;
      last_name?: string | null;
      ssno?: string | null;
      licensenum?: string | null;
      hire_date?: string | null;
      end_date?: string | null;
      comments?: string | null;
    };

    if (body.full_name !== undefined && body.full_name.trim().length === 0) {
      return errorResponse(422, 'validation_error', 'Full name cannot be empty.', {
        full_name: ['Required.'],
      });
    }
    const email = body.email?.trim();
    if (
      email &&
      D.teachers.some(
        (t) => t.id !== teacher.id && t.email.toLowerCase() === email.toLowerCase(),
      )
    ) {
      return errorResponse(409, 'duplicate_email', 'A lecturer with this email already exists.');
    }

    if (body.full_name !== undefined) teacher.full_name = body.full_name.trim();
    if (body.email !== undefined) teacher.email = (body.email ?? '').trim();
    if (body.phone !== undefined) teacher.phone = (body.phone ?? '').trim();
    if (body.subject_specializations !== undefined) {
      teacher.subject_specializations = body.subject_specializations ?? [];
    }
    // Extended profile edits (all optional; empty strings clear the field).
    if (body.bio !== undefined) teacher.bio = (body.bio ?? '').trim() || undefined;
    if (body.gender !== undefined) teacher.gender = body.gender ?? undefined;
    if (body.academic_qualification !== undefined)
      teacher.academic_qualification = (body.academic_qualification ?? '').trim() || undefined;
    if (body.designation !== undefined)
      teacher.designation = (body.designation ?? '').trim() || undefined;
    if (body.address !== undefined) teacher.address = (body.address ?? '').trim() || undefined;
    // D39 employment record. Same rule as the rest: absent leaves alone, blank clears.
    if (body.first_name !== undefined)
      teacher.first_name = (body.first_name ?? '').trim() || undefined;
    if (body.last_name !== undefined)
      teacher.last_name = (body.last_name ?? '').trim() || undefined;
    if (body.ssno !== undefined) teacher.ssno = (body.ssno ?? '').trim() || undefined;
    if (body.licensenum !== undefined) {
      const licence = (body.licensenum ?? '').trim();
      // Mirrors `LICENSE_PATTERN` in teachers/schemas.py. The mock validates because a
      // form that passes here and 422s against the real API is worse than no mock.
      if (licence && !/^[A-Za-z0-9-]{1,15}$/.test(licence)) {
        return errorResponse(422, 'validation_error', 'Some fields need attention.', {
          licensenum: ['Letters, digits and hyphens only.'],
        });
      }
      teacher.licensenum = licence || undefined;
    }
    if (body.hire_date !== undefined) teacher.hire_date = body.hire_date || undefined;
    if (body.end_date !== undefined) teacher.end_date = body.end_date || undefined;
    if (body.comments !== undefined)
      teacher.comments = (body.comments ?? '').trim() || undefined;
    // D39 `015` — this PATCH is the edit, so it is what stamps `updated_at`. Without it
    // the demo would show "Last updated —" forever and the populated path would never
    // be exercised.
    teacher.updated_at = DEMO_TODAY_ISO;
    if (body.expertise !== undefined) {
      teacher.expertise = (body.expertise ?? [])
        .map((e) => ({
          area: e.area.trim(),
          level: Math.max(0, Math.min(100, Math.round(e.level))),
        }))
        .filter((e) => e.area.length > 0);
    }
    return HttpResponse.json(toDetail(teacher));
  }),

  // POST /teachers/{id}/status — activate/deactivate. Deactivating a teacher who still
  // has active assignments is blocked (409 teacher_has_active_assignments).
  http.post(`${API_BASE_URL}/teachers/:teacherId/status`, async ({ params, request }) => {
    const teacher = resolveTeacher(String(params.teacherId));
    if (!teacher) return errorResponse(404, 'not_found', 'Lecturer not found.');
    const body = (await request.json()) as { status: DemoTeacher['status'] };

    if (body.status === 'inactive') {
      const active = activeAssignmentsOf(teacher.id);
      if (active.length > 0) {
        return errorResponse(
          409,
          'teacher_has_active_assignments',
          'This lecturer is still assigned to active offerings. Reassign those offerings before deactivating.',
          { assignments: assignmentRefs(active).map((a) => `${a.label} · ${a.course_name}`) },
        );
      }
    }
    teacher.status = body.status;
    return HttpResponse.json(toDetail(teacher));
  }),

  // DELETE /teachers/{id} — hard delete; blocked if assigned to any active class_subject.
  http.delete(`${API_BASE_URL}/teachers/:teacherId`, ({ params }) => {
    const teacher = resolveTeacher(String(params.teacherId));
    if (!teacher) return errorResponse(404, 'not_found', 'Lecturer not found.');
    const active = activeAssignmentsOf(teacher.id);
    if (active.length > 0) {
      return errorResponse(
        409,
        'teacher_has_active_assignments',
        'This lecturer is assigned to one or more active offerings and cannot be deleted. Reassign or deactivate those offerings first.',
        { assignments: assignmentRefs(active).map((a) => `${a.label} · ${a.course_name}`) },
      );
    }
    D.teachers = D.teachers.filter((t) => t.id !== teacher.id);
    return new HttpResponse(null, { status: 204 });
  }),
];
