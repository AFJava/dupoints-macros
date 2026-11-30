import { supabase } from './supabaseClient.js';
import { authFetch } from './api.js';

export async function createMealLog(mealLogData) {
    const { data: {session}, error } = await supabase.auth.getSession();
    if (error){
        throw new Error(error.message);
    } 
    
    if (!session) {
        throw new Error('You must be logged in to create a meal log.');
    }
    
    const response = await fetch('http://localhost:3001/api/meal-logs', {
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify(mealLogData)
});

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to create meal log.');
    }

return await response.json();
}

// Delete one of the logged-in user's meal logs by id.
export async function deleteMealLog(id) {
    const response = await authFetch(`/api/meal-logs/${id}`, { method: 'DELETE' });

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to delete meal log.');
    }
}
