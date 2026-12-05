import { inferContactKind, inferContactTitle } from './department.util';

describe('inferContactKind', () => {
  it('classifies recruiters as hr_recruiter', () => {
    expect(
      inferContactKind({
        email: 'talent@acme.com',
        title: 'Recruiter',
        department: 'talent',
      }),
    ).toBe('hr_recruiter');
  });

  it('classifies engineers as peer_employee', () => {
    expect(
      inferContactKind({
        email: 'jane@acme.com',
        title: 'Senior Software Engineer',
        department: 'engineering',
      }),
    ).toBe('peer_employee');
  });
});

describe('inferContactTitle', () => {
  it('detects recruiter local-parts', () => {
    expect(inferContactTitle('recruiting@acme.com', '')).toBe('Recruiter');
  });
});
