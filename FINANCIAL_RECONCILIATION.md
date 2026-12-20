# Financial controls

707de91 introduced no new journal posting path. The preview and QA copy each had zero account.move rows before QA tests. That is insufficient evidence of balance parity, counterparty reconciliation, duplicate prevention, or forecast accuracy. Do not equate empty ledgers with zero unexplained differences.

Production payroll is blocked. custom_addons/mep_workforce/models/payroll.py applies employee percentage fields to gross pay. The [Malta authority 2026 Class 1 table](https://mtca.gov.mt/personal-tax/fss/social-security-contribution-rates/class-1---social-security-contribution-rates/2026) distinguishes weekly pay categories, employee and employer obligations and maternity contributions. No verified mapping to every applicable category, cap, election, tax withholding or correction exists. Require statutory examples and payroll specialist sign-off before real payments.

For stock, reconcile receipt, internal movement, consumption, returns, supplier bills and analytic costs at source transaction level. Do not sum supplier expense and stock consumption automatically.
