
// Simple in-memory storage for the Phone Server
// In production, this would connect to MongoDB/Postgres

const APPOINTMENTS = [];

export const db = {
  checkAvailabilityResult: (branchId, dateStr) => {
    const requestedDate = new Date(dateStr);
    if (isNaN(requestedDate.getTime())) return { available: false, message: "Invalid date format." };

    // Simple business logic for demo (Morley Branch)
    const hour = requestedDate.getHours();
    const day = requestedDate.getDay(); // 0 = Sunday

    if (day === 0 || day === 6) return { available: false, message: "We are closed on weekends." };
    if (hour < 9 || hour >= 17) return { available: false, message: "We are only open 9am to 5pm." };
    
    // Check conflicts
    const conflict = APPOINTMENTS.find(a => Math.abs(new Date(a.date).getTime() - requestedDate.getTime()) < 30 * 60000);
    
    if (conflict) {
       // Simple alternative logic
       const nextSlot = new Date(requestedDate.getTime() + 60 * 60000);
       return { available: false, message: `That time is taken. How about ${nextSlot.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}?` };
    }

    return { available: true, message: "Slot available." };
  },

  bookAppointment: (branchName, customerName, dateStr, reason, notes) => {
    const check = db.checkAvailabilityResult('b2', dateStr);
    if (!check.available) return check.message;

    APPOINTMENTS.push({
        id: Math.random().toString(36).substr(2, 9),
        branchName,
        customerName,
        date: dateStr,
        reason,
        notes,
        created: new Date()
    });

    console.log("Creating Appointment:", { branchName, customerName, dateStr });
    return `Success: Appointment booked for ${customerName} on ${new Date(dateStr).toLocaleString()}.`;
  },

  cancelAppointment: (customerName, dateStr) => {
     // Mock cancellation
     return `Success: Appointment for ${customerName} has been cancelled.`;
  },
  
  confirmAppointment: (customerName) => {
      return `Success: Appointment confirmed.`;
  }
};