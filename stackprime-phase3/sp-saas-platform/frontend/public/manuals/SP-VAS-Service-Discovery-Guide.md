# StackPrime SP VAS Premium
## SAFE_DISCOVERY and Service Discovery Operations Guide

**Publisher:** StackPrime Consulting Ltd  
**Product:** SP VAS Premium  
**Operating mode:** SAFE_DISCOVERY  
**Document version:** 1.0

### 1. Purpose and operating boundary

This guide explains how an authorised operator prepares, submits and reviews a service-discovery assessment using SP VAS.

SP VAS is intended for controlled discovery of approved assets. It is not permission to scan arbitrary public systems, third-party infrastructure or networks outside the approved engagement.

**Written authorisation and a clearly bounded scope are mandatory.**

### 2. SAFE_DISCOVERY principles

Before creating an assessment:

- Identify the asset owner and responsible technical contact.
- Obtain written approval for the exact assets and address ranges.
- Record the approval or change reference.
- Confirm the permitted assessment window.
- Identify any fragile, business-critical or excluded systems.
- Ensure the operator account has the required SP VAS entitlement.

The application validates scope and rejects unsupported or unrestricted entries such as URLs, wildcards, unrestricted ranges and duplicates. Do not work around these controls.

### 3. Prepare the scope

Build an explicit inventory of approved targets. For each target, retain:

- Asset name or identifier.
- Approved IP address or supported address range.
- Business owner.
- Environment or network segment.
- Authorisation reference.
- Any restrictions or exclusions.

Review every entry with the asset owner before submission. Do not include an entire network merely because one host in that network is authorised.

### 4. Create and authorise an assessment

1. Open SP VAS Desktop Manager.
2. Start a new assessment draft.
3. Enter the approved target scope using the application's supported format.
4. Review the complete target list.
5. Resolve validation errors rather than bypassing them.
6. Enter the authorisation reference.
7. Explicitly confirm that the assessment is authorised.
8. Submit the assessment for processing only when the application accepts the scope and entitlement.

An assessment draft is not the same as permission to run discovery. The authorisation reference and confirmation are deliberate safeguards.

### 5. Discovery and evidence

Depending on the target, permissions, network reachability and supported checks, assessment output may include information about:

- Discovered assets and attack-surface exposure.
- Network ports and identified services.
- Hardware and software observations.
- Patch gaps and end-of-life software indicators.
- Known vulnerability references, including CVEs where applicable.
- Configuration and access-control observations.
- Supporting evidence and remediation recommendations.

Not every check will produce a result for every asset. A missing observation does not prove that a control is present or that an asset is secure.

### 6. Understand service and port observations

A discovered port indicates that a service responded or was observed under the assessment conditions. It does not, by itself, establish that the service is vulnerable.

For each observation:

1. Confirm the asset identity.
2. Review the port and transport details shown in the finding.
3. Check the service identification and evidence.
4. Confirm whether the service is expected for that asset.
5. Ask the service owner to validate business need.
6. Record unnecessary exposure for remediation through the approved change process.

Service identification can be incomplete or ambiguous. Validate important findings with the system owner.

### 7. Vulnerability, patch and end-of-life observations

Where available, SP VAS may associate software observations with known CVE references, patch gaps or end-of-life indicators.

Operators should:

- Verify the affected product and version.
- Check vendor advisories and the organisation's vulnerability-management process.
- Review the evidence and confidence of the observation.
- Assess exposure and business impact.
- Prioritise remediation using the organisation's risk process.
- Test patches and configuration changes before production rollout.

A CVE reference is not proof that a specific target is exploitable. Applicability depends on the actual product, version, configuration and vendor guidance.

### 8. Configuration and access observations

Review configuration and access findings with the relevant system owner. Validate the observed condition before changing production settings.

Examples of remediation activities may include:
- Removing unnecessary exposed services.
- Restricting administrative interfaces to approved networks.
- Updating unsupported software.
- Applying vendor security patches.
- Reviewing privileged accounts and access policies.
- Correcting insecure configuration settings.

Use normal approval, testing, backup and change-control procedures.

### 9. Findings triage

For each finding, capture:

- Asset and service affected.
- Finding title and severity shown by the application.
- Evidence and observation details.
- Relevant vulnerability or lifecycle reference.
- Business impact.
- Assigned owner.
- Agreed remediation.
- Target completion date.
- Verification evidence after remediation.

Do not alter evidence to make a finding appear resolved. Record accepted risks through the organisation's formal risk-acceptance process.

### 10. Generate the assessment report

1. Wait for the assessment to complete.
2. Review the findings in the Desktop Manager.
3. Resolve obvious asset-identification errors with the asset owner.
4. Generate the PDF report.
5. Open the reports list and download the report.
6. Review the report before distributing it.
7. Store it in an access-controlled repository.

The PDF report is an assessment record. It should be handled as confidential infrastructure information.

### 11. Limitations and interpretation

Discovery results depend on scope, reachability, permissions, timing, service responses and the checks supported by the installed product version.

- A host that does not respond may be offline, filtered or unreachable; do not infer that it does not exist.
- A detected service may be expected or intentionally exposed.
- Version detection may be incomplete.
- Vulnerability matching requires validation against vendor information.
- A clean result is not a guarantee that an asset has no vulnerabilities.
- The report reflects the assessment conditions and time, not a permanent security state.

### 12. Operational safeguards

- Keep assessments within the approved scope and window.
- Do not scan third-party or public targets without explicit written permission.
- Do not use discovery results to access systems or data.
- Stop if the target owner reports unexpected impact.
- Escalate suspected service disruption immediately.
- Preserve assessment evidence and audit references.
- Protect reports, logs and asset inventories.

### 13. Close-out

At the end of the assessment:

1. Confirm that the assessment has reached a final state.
2. Download and securely store the report.
3. Share findings only with authorised stakeholders.
4. Assign remediation owners.
5. Track remediation through change management.
6. Schedule a follow-up assessment when authorised.
7. Retain evidence according to organisational policy.

### 14. Support

StackPrime Consulting Ltd  
Website: https://stackprimeconsulting.com.ng  
SaaS: https://app.stackprimeconsulting.com.ng  
Support: support@stackprimeconsulting.com.ng

**Document:** SP VAS SAFE_DISCOVERY and Service Discovery Operations Guide  
**Version:** 1.0
