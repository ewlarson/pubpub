import { mapGrants } from './reporter.mjs';
import { formatScholarProgramAssociation, parseDate } from './scholars.mjs';

const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const findInvestigator = (person, investigators) => investigators?.find((pi) =>
  normalize(pi.first_name) === normalize(person.foreName) &&
  normalize(pi.last_name) === normalize(person.lastName)
);

export const traineeFiscalYears = (start, today) => {
  const first = start.getFullYear();
  const last = today.getFullYear() + (today.getMonth() >= 9 ? 1 : 0);
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
};

export const buildTraineeRecord = (person, projects, today) => {
  const organizations = new Set(['University of Minnesota', ...person.grantOrganizations].map(normalize));
  const atListedOrg = (project) => organizations.has(normalize(project.organization?.org_name));
  // An exact PI name at a known institution anchors a RePORTER profile. Follow
  // that same profile across moves, without accepting unrelated namesakes.
  const candidates = projects.map((project) => ({
    project,
    pi: findInvestigator(person, project.principal_investigators)
  })).filter(({ pi }) => pi);
  const profiles = new Set(candidates.filter(({ project }) => atListedOrg(project))
    .map(({ pi }) => pi.profile_id).filter(Boolean));
  const eligible = candidates.filter(({ project, pi }) => {
    const start = parseDate(project.project_start_date?.slice(0, 10));
    return start && start >= person.startDate && start <= today &&
      (atListedOrg(project) || profiles.has(pi.profile_id));
  }).map(({ project }) => project);

  const { id, name, foreName, lastName, orcid, projectTitle, program } = person;
  return {
    id, name, foreName, lastName, orcid, projectTitle,
    programs: [program],
    programAssociations: [formatScholarProgramAssociation(person)],
    grants: mapGrants(person, eligible, (member, pis) =>
      findInvestigator(member, pis).is_contact_pi ? 'Contact PI' : 'PI')
  };
};
