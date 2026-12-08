import { useMemo, useState } from 'react';
import {
  Box,
  Grid,
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { EmptyState, StatCard, StatusBadge } from '@shared/components';
import type { StatusKind } from '@shared/components';
import { formatSchoolDateWithWeekday } from '@shared/utils/schoolDate';
import { formatTime } from '@features/offerings/meetingFormat';
import type { AttendanceStatus } from '@shared/types/enums';
import { attendanceStatusMeta } from '../attendanceStatus';
import type { MyAttendanceResponse } from '../types';

const STATUS_TO_KIND: Record<AttendanceStatus, StatusKind> = {
  present: 'success',
  absent: 'error',
  late: 'warning',
  excused: 'info',
};

const ALL = 'all';

export interface StudentAttendanceViewProps {
  data: MyAttendanceResponse;
  /** Empty-state wording — "your lecturers" for the student, "lecturers" for staff. */
  emptyDescription: { all: string; course: string };
  /** When set, the history table scrolls inside the available height (full-page use). */
  fillHeight?: boolean;
}

/**
 * One student's attendance across their courses: a course picker, rate cards, a
 * per-course breakdown and the dated history. Shared by the student's own "My
 * attendance" screen and the Attendance tab on the Dean's student profile, so both
 * render the same payload (`/attendance/me` and `/attendance/students/{id}`) the same way.
 *
 * Attendance is recorded PER OFFERING: "All courses" shows the overall rate plus the
 * per-course breakdown and labels every history row with its course; picking one course
 * narrows the cards and the history to that course's marks only.
 */
export function StudentAttendanceView({
  data,
  emptyDescription,
  fillHeight = false,
}: StudentAttendanceViewProps) {
  const [picked, setPicked] = useState<string>(ALL);

  const offerings = useMemo(() => data.offerings ?? [], [data]);
  const byId = useMemo(
    () => new Map(offerings.map((o) => [o.offering.offering.id, o])),
    [offerings],
  );

  // A period switch can leave a course selected that the new period does not have; fall
  // back to "All courses" rather than showing an empty course.
  const selected = picked === ALL ? null : (byId.get(picked) ?? null);
  const selectedId = selected ? picked : ALL;
  const summary = selected ? selected.summary : data.summary;
  const history = selected
    ? data.history.filter((h) => h.offering_id === selectedId)
    : data.history;
  const courseName = (offeringId: string) => {
    const ref = byId.get(offeringId)?.offering.offering;
    return ref ? `${ref.label} — ${ref.course.name}` : '—';
  };

  return (
    <>
      {offerings.length > 0 && (
        <Box sx={{ mb: 2, maxWidth: 480 }}>
          <TextField
            select
            fullWidth
            size="small"
            label="Course"
            value={selectedId}
            onChange={(e) => setPicked(e.target.value)}
            helperText={
              selected && selected.offering.teachers.length > 0
                ? `Lecturer: ${selected.offering.teachers.map((t) => t.name).join(', ')}`
                : ' '
            }
          >
            <MenuItem value={ALL}>All courses</MenuItem>
            {offerings.map((o) => (
              <MenuItem key={o.offering.offering.id} value={o.offering.offering.id}>
                {o.offering.offering.label} — {o.offering.offering.course.name}
              </MenuItem>
            ))}
          </TextField>
        </Box>
      )}

      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} md={3}>
          <StatCard label="Present rate" value={`${summary.pct_present}%`} color="success" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard label="Absent" value={summary.absent} color="error" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard label="Late" value={summary.late} color="warning" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard label="Excused" value={summary.excused} color="info" />
        </Grid>
      </Grid>

      {!selected && offerings.length > 0 && (
        <>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
            By course
          </Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ mb: 3, flexShrink: 0 }}>
            <Table size="small" aria-label="Attendance by course">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Course</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>Lecturer</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">
                    Present rate
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">
                    Absent
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">
                    Late
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">
                    Excused
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {offerings.map((o) => {
                  const ref = o.offering.offering;
                  const s = o.summary;
                  const marked = s.present + s.absent + s.late + s.excused;
                  return (
                    <TableRow
                      key={ref.id}
                      hover
                      onClick={() => setPicked(ref.id)}
                      sx={{ cursor: 'pointer' }}
                    >
                      <TableCell>
                        {ref.label} — {ref.course.name}
                      </TableCell>
                      <TableCell>
                        {o.offering.teachers.map((t) => t.name).join(', ') || '—'}
                      </TableCell>
                      <TableCell align="right">
                        {marked === 0 ? 'Not recorded' : `${s.pct_present}%`}
                      </TableCell>
                      <TableCell align="right">{s.absent}</TableCell>
                      <TableCell align="right">{s.late}</TableCell>
                      <TableCell align="right">{s.excused}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}

      {history.length === 0 ? (
        <EmptyState
          title="No attendance recorded yet"
          description={selected ? emptyDescription.course : emptyDescription.all}
        />
      ) : (
        <TableContainer
          component={Paper}
          variant="outlined"
          sx={fillHeight ? { flex: 1, minHeight: 0, overflow: 'auto' } : { maxHeight: 520 }}
        >
          <Table aria-label="Attendance history" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Date</TableCell>
                {!selected && <TableCell sx={{ fontWeight: 600 }}>Course</TableCell>}
                <TableCell sx={{ fontWeight: 600 }}>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {history.map((row) => (
                // (date, offering, session) is unique: an offering that meets twice in a
                // day has one mark per session.
                <TableRow key={`${row.date}:${row.offering_id}:${row.start_time ?? ''}`}>
                  <TableCell>
                    {/* D39 — dd/mm/yyyy; the weekday stays, it is how a missed day is read. */}
                    {formatSchoolDateWithWeekday(row.date, 'long')}
                    {row.start_time ? ` · ${formatTime(row.start_time)}` : ''}
                  </TableCell>
                  {!selected && <TableCell>{courseName(row.offering_id)}</TableCell>}
                  <TableCell>
                    <StatusBadge
                      label={attendanceStatusMeta(row.status).label}
                      kind={STATUS_TO_KIND[row.status]}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </>
  );
}

export default StudentAttendanceView;
