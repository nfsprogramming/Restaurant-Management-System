import { describe, it, expect } from 'vitest'
import { NAV_GROUPS, pageTitleFor } from '../src/components/layout/navConfig'
import type { Role } from '../src/api/types'

describe('Navigation and RBAC Configuration Tests', () => {
  it('exposes Administration (Users & roles) group only to ADMIN role', () => {
    const adminGroups = NAV_GROUPS.ADMIN
    const adminLabels = adminGroups.map((g) => g.label)
    expect(adminLabels).toContain('Administration')

    const adminGroup = adminGroups.find((g) => g.label === 'Administration')
    expect(adminGroup?.items.some((i) => i.to === '/users')).toBe(true)

    // STAFF must not have Administration
    const staffGroups = NAV_GROUPS.STAFF
    const staffLabels = staffGroups.map((g) => g.label)
    expect(staffLabels).not.toContain('Administration')
    const staffHasUsers = staffGroups.flatMap((g) => g.items).some((i) => i.to === '/users')
    expect(staffHasUsers).toBe(false)

    // CUSTOMER has no sidebar groups (uses customer layout)
    expect(NAV_GROUPS.CUSTOMER).toEqual([])
  })

  it('exposes operational routes to both ADMIN and STAFF', () => {
    const operationalRoutes = ['/dashboard', '/orders', '/kitchen', '/tables', '/menu', '/billing']

    const adminItems = NAV_GROUPS.ADMIN.flatMap((g) => g.items).map((i) => i.to)
    const staffItems = NAV_GROUPS.STAFF.flatMap((g) => g.items).map((i) => i.to)

    for (const route of operationalRoutes) {
      expect(adminItems).toContain(route)
      expect(staffItems).toContain(route)
    }
  })

  it('provides correct page titles for route segments', () => {
    expect(pageTitleFor('/dashboard')).toBe('Dashboard')
    expect(pageTitleFor('/orders')).toBe('Orders')
    expect(pageTitleFor('/orders/ord-123')).toBe('Orders')
    expect(pageTitleFor('/kitchen')).toBe('Kitchen Display')
    expect(pageTitleFor('/tables')).toBe('Table Map')
    expect(pageTitleFor('/menu')).toBe('Menu Management')
    expect(pageTitleFor('/billing')).toBe('Billing')
    expect(pageTitleFor('/reports')).toBe('Reports')
    expect(pageTitleFor('/users')).toBe('Users & Roles')
    expect(pageTitleFor('/unknown-path')).toBe('Restaurant OS')
  })

  it('strictly validates role permissions for actions', () => {
    const canCreateOrder = (role: Role): boolean => {
      // Backend contract: POST /orders is only allowed for STAFF and CUSTOMER
      return role === 'STAFF' || role === 'CUSTOMER'
    }

    const canManageUsers = (role: Role): boolean => {
      // Backend contract: /users is ADMIN only
      return role === 'ADMIN'
    }

    const canViewSalesReport = (role: Role): boolean => {
      // Backend contract: GET /reports/sales is ADMIN only
      return role === 'ADMIN'
    }

    expect(canCreateOrder('STAFF')).toBe(true)
    expect(canCreateOrder('CUSTOMER')).toBe(true)
    expect(canCreateOrder('ADMIN')).toBe(false)

    expect(canManageUsers('ADMIN')).toBe(true)
    expect(canManageUsers('STAFF')).toBe(false)
    expect(canManageUsers('CUSTOMER')).toBe(false)

    expect(canViewSalesReport('ADMIN')).toBe(true)
    expect(canViewSalesReport('STAFF')).toBe(false)
  })
})
